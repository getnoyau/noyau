// SPDX-License-Identifier: AGPL-3.0-only
// Builders for the project map nodes that come from declarations (agents, modules, manifest maps, scan results).
import { describeCron, nextCronRun } from "./schedule-text.js";
import { keyLines } from "./map-scanner.js";
import { clip, cronLabel } from "./map-sources.js";
import { apiStatus } from "./map-graph.js";

const ASSISTANT_COST = { claude: "Claude (Anthropic)", "claude-design": "Claude (Anthropic)", codex: "Codex (OpenAI)", antigravity: "Antigravity (Google)" };
export const DIFFUSION_UNIT = /(social|telegram|tiktok|publish|youtube|twitter|outreach|newsletter|mailing)/i;
const API_LABELS = {
  telegram: "Telegram", x: "X", youtube: "YouTube", gmail: "Gmail", cloudflare: "Cloudflare", tiktok: "TikTok", canva: "Canva",
  brevo: "Brevo", github: "GitHub", openai: "OpenAI", anthropic: "Anthropic", llm: "Fournisseurs LLM", google: "Google", ses: "Amazon SES",
  listmonk: "listmonk + SES", openverse: "Openverse", rss: "Flux RSS", androidpublisher: "Google Play", "google-avatars": "Google (photos de profil)",
  qonto: "Qonto", indexnow: "IndexNow", onesignal: "OneSignal", notion: "Notion", drive: "Google Drive",
};
export const SCAN_SHEET_SOURCE = "automatically drafted from the scan (needs review)";

function apiLabel(name) {
  return API_LABELS[name] || name.replace(/(^|-)\w/g, (part) => part.toUpperCase()).replace(/-/g, " ");
}

function agentState(agent, state) {
  if (state) return state;
  if (agent.running) return "available";
  return agent.archived ? "archived" : "paused";
}

function agentLifecycle(agent) {
  if (agent.archived) return "archivé";
  return agent.running ? "actif" : "en pause";
}

export function agentNode(agent, state, cwdProject) {
  let status = "ok";
  if (agent.archived || !agent.running) status = "stop";
  else if (state === "working") status = "run";
  return {
    id: `agent:${agent.id}`, type: "agent", label: agent.name || agent.id, zone: "agents", status,
    archived: agent.archived, paused: !agent.running && !agent.archived, sessionId: agent.id,
    meta: {
      what: clip(String(agent.description || "").replace(/^(?:Created by|Créé par) [^:]+:\s+/, ""), 240) || null,
      cost: "subscription", costNote: `${ASSISTANT_COST[agent.assistant] || agent.assistant || "assistant"} subscription`,
      lifecycle: agentLifecycle(agent), manage: "Noyau · project sidebar",
      assistant: agent.assistant || null, createdAt: agent.createdAt || null, archivedAt: agent.archivedAt || null,
      state: agentState(agent, state), canMessage: agent.running && !agent.archived, cwdProject,
    },
  };
}

function moduleZone(module, map) {
  if (map?.zone) return map.zone;
  if (DIFFUSION_UNIT.test(module.moduleId)) return "diffusion";
  return /prod/i.test(module.executionHost || "") ? "prod" : "infra";
}

export function moduleNodeOf(module, map) {
  return {
    id: `module:${module.moduleId}`, type: "module", label: module.name, zone: moduleZone(module, map),
    status: "ok", glyph: module.glyph, accent: module.accent,
    meta: { what: module.description, whatSource: "module manifest", environment: module.environmentOverride || module.environment || "development", host: module.executionHost || null, units: module.controlUnits || [], owner: "Noyau module" },
  };
}

// A node declared in a manifest map; `keyed` is its state read from the module's status action.
export function declaredNode(id, node, module, map, keyed) {
  return {
    id, type: node.type === "bot" ? "service" : node.type, role: node.type === "bot" ? "bot" : null, label: node.label,
    zone: node.zone || map.zone || (node.type === "api" ? "external" : "prod"),
    status: node.statusKey ? (keyed || "unknown") : "ok",
    meta: {
      schedule: node.schedule, host: node.host, what: node.desc, whatSource: node.desc ? "map" : null, verify: node.verify,
      produces: node.produces, dependsOn: node.dependsOn, owner: node.owner || module.name, declared: true,
      statusSource: node.statusKey ? module.name : null, usedIn: node.usedIn, keys: node.keys, cost: node.cost,
      costNote: node.costNote, quota: node.quota, lifecycle: node.lifecycle || "actif", manage: node.manage,
    },
  };
}

function cronWhatSource(extra, entry) {
  if (extra.desc) return "map";
  return entry.comment ? "crontab comment" : null;
}

export function remoteCronNode(id, entry, module, map, cronState, now) {
  const extra = map.crons.entries[entry.id] || {};
  const utc = map.crons.timezone === "UTC";
  return {
    id, type: "cron", label: extra.label || cronLabel(entry),
    zone: map.crons.zone || map.zone || "prod", status: cronState,
    meta: {
      host: map.crons.host, user: entry.user, schedule: entry.schedule, scheduleText: describeCron(entry.schedule, { timezone: utc ? "UTC" : "" }),
      nextRun: nextCronRun(entry.schedule, { from: new Date(now), utc }), command: entry.command, script: entry.script,
      what: extra.desc || entry.comment || null, whatSource: cronWhatSource(extra, entry), note: extra.desc && entry.comment ? entry.comment : null,
      verify: extra.verify || false, produces: extra.produces || [], dependsOn: extra.dependsOn || [], owner: extra.owner || module.name,
      usedIn: extra.usedIn || [], keys: extra.keys?.length ? extra.keys : map.crons.defaultKeys, cost: extra.cost || null,
      costNote: extra.costNote || null, quota: extra.quota || null, lifecycle: extra.lifecycle || "actif",
      manage: extra.manage || `crontab ${entry.user || ""} (infra/crontab, deploy-prod)`.trim(),
      statusSource: map.crons.statusKey ? `${module.name} (cron health)` : null,
    },
  };
}

// External APIs declared under "apis": shown even without links, with their sheet.
export function addDeclaredApis(graph, maps) {
  for (const { module, map } of maps) {
    if (!map || module.removed) continue;
    for (const [name, info] of Object.entries(map.apis || {})) {
      const lifecycle = info.lifecycle || "actif";
      graph.addNode({
        id: `api:${name}`, type: "api", label: info.label || apiLabel(name), zone: "external", status: apiStatus(lifecycle), declared: true,
        meta: { what: info.desc, whatSource: info.desc ? "map" : null, usedIn: info.usedIn, keys: info.keys, cost: info.cost || "unknown", costNote: info.costNote, quota: info.quota, lifecycle, manage: info.manage, verify: info.verify, produces: info.produces, dependsOn: info.dependsOn },
      });
    }
  }
}

function declaredRef(graph, ref, module, localIds, resolveAgent) {
  if (ref.startsWith("local:")) return localIds.get(`${module.moduleId}:${ref.slice(6)}`) || null;
  if (ref.startsWith("unit:")) return graph.resolve(ref);
  if (ref.startsWith("api:")) return graph.addNode({ id: ref, type: "api", label: apiLabel(ref.slice(4)), zone: "external", status: "ok", meta: { cost: "unknown", lifecycle: "actif" } }).id;
  if (ref.startsWith("module:")) return graph.nodes.has(ref) ? ref : null;
  if (ref.startsWith("agent:")) return resolveAgent(ref.slice(6));
  return null;
}

// Declared links (cron -> script -> service/API).
export function addDeclaredLinks(graph, maps, localIds, resolveAgent) {
  for (const { module, map } of maps) {
    if (!map || module.removed) continue;
    for (const link of map.links) {
      const source = declaredRef(graph, link.source, module, localIds, resolveAgent);
      const target = declaredRef(graph, link.target, module, localIds, resolveAgent);
      graph.addLink(source, target, "calls", { label: link.label });
    }
  }
}

function detectedSummary(provider) {
  if (provider.hosts.length) return ` (${provider.hosts.slice(0, 3).join(", ")})`;
  return provider.sdks.length ? ` (paquet ${provider.sdks[0].name})` : "";
}

function providerLifecycle(provider) {
  if (provider.gone) return "plus détecté";
  return provider.guessed ? "à confirmer" : "actif";
}

// A provider found by the scan: completes the declared API node, or adds one.
export function addProviderNode(graph, provider, sheet, scannedAt, rel) {
  const id = `api:${provider.slug}`;
  const detected = { hosts: provider.hosts.slice(0, 8), sdks: provider.sdks.map((sdk) => sdk.name), files: provider.fileCount, scannedAt, gone: Boolean(provider.gone) };
  const usedIn = sheet?.usedIn?.length ? sheet.usedIn : provider.files.slice(0, 6).map(rel);
  const existing = graph.nodes.get(id);
  if (existing) {
    existing.meta.detected = detected;
    if (!existing.meta.keys?.length && provider.keys.length) existing.meta.keys = keyLines(provider.keys, rel);
    if (!existing.meta.usedIn?.length) existing.meta.usedIn = usedIn;
    if (!existing.meta.what && sheet?.what) Object.assign(existing.meta, { what: sheet.what, whatSource: SCAN_SHEET_SOURCE });
    return;
  }
  graph.addNode({
    id, type: "api", label: provider.label, zone: "external", status: provider.gone ? "stop" : "ok", declared: true, scanned: true, gone: Boolean(provider.gone),
    meta: {
      what: sheet?.what || `Detected in the code${detectedSummary(provider)}.`,
      whatSource: sheet?.what ? SCAN_SHEET_SOURCE : "scan",
      usedIn, keys: keyLines(provider.keys, rel),
      cost: provider.cost || "unknown", lifecycle: providerLifecycle(provider), detected,
    },
  });
}

export function triggersOf(unit) {
  return String(unit?.Triggers || "").split(/\s+/).filter(Boolean);
}
