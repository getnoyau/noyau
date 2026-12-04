// SPDX-License-Identifier: AGPL-3.0-only
// In-memory graph of one project map (nodes + links) and the pure passes run once every source is added.
import { COSTS, PAID, clip, redact } from "./map-sources.js";

const LIVE_LINK_MS = 3_600_000;
const CHAT_TEXT_CHARS = 1200;
const CHAT_LIMIT = 80;
const MAX_LINK_WEIGHT = 4;
const STOPPED_LIFECYCLES = new Set(["en pause", "non utilisé", "plus détecté"]);

export class MapGraph {
  constructor() {
    this.nodes = new Map();
    this.links = new Map();
    // A service started by a single timer is drawn as one node (the timer): links to it go to the timer.
    this.unitAlias = new Map();
  }

  addNode(node) {
    const existing = this.nodes.get(node.id);
    if (existing) return existing;
    const created = { activity: 0, zone: "infra", status: "ok", meta: {}, ...node };
    this.nodes.set(node.id, created);
    return created;
  }

  addLink(rawSource, rawTarget, kind, { at = null, count = 1, label = null } = {}) {
    const source = this.unitAlias.get(rawSource) || rawSource;
    const target = this.unitAlias.get(rawTarget) || rawTarget;
    if (!source || !target || source === target) return;
    const id = `${source}>${target}>${kind}`;
    const link = this.links.get(id) || { id, source, target, kind, count: 0, lastAt: null, label };
    link.count += count;
    if (at && (!link.lastAt || at > Date.parse(link.lastAt))) link.lastAt = new Date(at).toISOString();
    this.links.set(id, link);
  }

  // Node id once timer aliases are applied, or null when the node does not exist.
  resolve(id) {
    const target = this.unitAlias.get(id) || id;
    return this.nodes.has(target) ? target : null;
  }
}

export function apiStatus(lifecycle) {
  if (lifecycle === "obsolète ?") return "unknown";
  return STOPPED_LIFECYCLES.has(lifecycle) ? "stop" : "ok";
}

// Links make non-agent nodes bigger; a link used in the last hour is drawn live. Undeclared APIs left unlinked are dropped.
export function weighActivity(graph, now) {
  const connected = new Set();
  for (const link of graph.links.values()) {
    for (const end of [link.source, link.target]) {
      connected.add(end);
      const node = graph.nodes.get(end);
      if (node && node.type !== "agent" && node.type !== "founder") node.activity += Math.min(link.count, MAX_LINK_WEIGHT) * 0.5;
    }
    link.live = Boolean(link.lastAt && now - Date.parse(link.lastAt) < LIVE_LINK_MS);
  }
  for (const node of graph.nodes.values()) {
    if (node.type === "api" && !node.declared && !connected.has(node.id)) graph.nodes.delete(node.id);
  }
}

// Founder corrections win over the manifest map, the scan and generated sheets.
export function applyOverrides(graph, overrides) {
  for (const [nodeId, fix] of Object.entries(overrides || {})) {
    const node = graph.nodes.get(nodeId);
    if (!node) continue;
    if (fix.what) Object.assign(node.meta, { what: fix.what, whatSource: "corrected by the founder" });
    if (fix.cost) node.meta.cost = fix.cost;
    if (fix.costNote !== undefined) node.meta.costNote = fix.costNote || null;
    if (fix.lifecycle) {
      node.meta.lifecycle = fix.lifecycle;
      if (node.type === "api") node.status = apiStatus(fix.lifecycle);
    }
    node.meta.corrected = fix.updatedAt || true;
  }
}

// Paid: declared on the API, or inherited from the paid APIs a cron or service calls.
export function markPaid(graph) {
  for (const node of graph.nodes.values()) {
    if (node.type === "api") node.paid = PAID.has(node.meta.cost);
  }
  for (const link of graph.links.values()) {
    const target = graph.nodes.get(link.target);
    const source = graph.nodes.get(link.source);
    if (link.kind !== "calls" || !target?.paid || !source || source.type === "api") continue;
    source.meta.paidVia = [...new Set([...(source.meta.paidVia || []), target.label])];
  }
  for (const node of graph.nodes.values()) {
    if (node.type !== "api" && node.type !== "agent" && PAID.has(node.meta.cost)) node.paid = true;
    if (node.meta.paidVia?.length) node.paidVia = true;
    if (node.meta.cost) node.meta.costLabel = COSTS[node.meta.cost];
  }
}

function chatEvent(event) {
  const item = { at: new Date(event.at).toISOString(), direction: event.direction, kind: event.kind, from: event.from, to: event.to || null, text: clip(redact(event.text), CHAT_TEXT_CHARS) };
  if (event.delegated) item.delegated = true;
  return item;
}

// Last messages of each agent, masked and clipped, plus their counters on the node.
export function summarizeChats(graph, chats) {
  const chatEvents = new Map();
  for (const [nodeId, events] of chats) {
    const dated = events.filter((event) => event.at).sort((a, b) => a.at - b.at);
    const list = dated.slice(-CHAT_LIMIT).map(chatEvent);
    chatEvents.set(nodeId, list);
    const node = graph.nodes.get(nodeId);
    if (!node) continue;
    let inbound = 0;
    let outbound = 0;
    let lastReplyAt = null;
    for (const event of list) {
      if (event.direction === "in") inbound += 1;
      if (event.direction === "out") outbound += 1;
      if (event.kind === "reply") lastReplyAt = event.at;
    }
    node.meta.inbound = inbound;
    node.meta.outbound = outbound;
    node.meta.lastReplyAt = lastReplyAt;
    node.meta.lastMessageAt = list.at(-1)?.at || null;
  }
  return chatEvents;
}

export function mapKpis(nodes, links, liveSessions, now) {
  const runningAgents = nodes.filter((node) => node.type === "agent" && !node.archived && !node.paused && !node.foreign && node.sessionId && liveSessions.has(node.sessionId));
  const services = nodes.filter((node) => node.type === "service" || node.type === "timer");
  let nextRun = null;
  for (const node of nodes) {
    const at = node.meta.nextRun;
    if (at && Date.parse(at) > now && (!nextRun || at.localeCompare(nextRun.at) < 0)) nextRun = { at, label: node.label };
  }
  let messages = 0;
  for (const link of links) if (link.kind === "message" || link.kind === "founder") messages += link.count;
  return {
    agents: runningAgents.length,
    working: runningAgents.filter((node) => node.status === "run").length,
    services: services.length,
    errors: services.filter((node) => node.status === "err").length + nodes.filter((node) => (node.type === "cron" || node.type === "module") && node.status === "err").length,
    nextRun,
    messages,
  };
}
