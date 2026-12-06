// SPDX-License-Identifier: AGPL-3.0-only
// ACP (Agent Client Protocol) client: JSON-RPC 2.0, one JSON message per line over stdio.
// Specification: https://agentclientprotocol.com - Noyau's own implementation.
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";

export const ACP_PROTOCOL_VERSION = 1;
const MAX_LINE = 32 * 1024 * 1024;

class AcpError extends Error {
  constructor({ code, message, data } = {}) {
    super(message || `Erreur ACP ${code}`);
    this.code = code;
    this.data = data;
  }
}

// Client side: we send requests to the agent and answer its own (permissions, files).
export class AcpConnection extends EventEmitter {
  constructor({ input, output, handlers = {} } = {}) {
    super();
    this.output = output;
    this.handlers = handlers;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    this.closed = false;
    input.setEncoding?.("utf8");
    input.on("data", (chunk) => this.receive(chunk));
    input.on("end", () => this.close(new Error("The ACP agent closed its output stream.")));
    input.on("error", (error) => this.close(error));
  }

  receive(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > MAX_LINE) return this.close(new Error("Message ACP trop long."));
    let index;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { this.emit("noise", line); continue; }
      void this.dispatch(message);
    }
  }

  async dispatch(message) {
    if (message.id != null && !message.method) {
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      if (message.error) waiting.reject(new AcpError(message.error));
      else waiting.resolve(message.result ?? null);
      return;
    }
    if (!message.method) return;
    if (message.id == null) {
      this.emit("notification", message.method, message.params || {});
      if (message.method === "session/update") this.emit("update", message.params || {});
      return;
    }
    const handler = this.handlers[message.method];
    if (!handler) return this.send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Unsupported method: ${message.method}` } });
    try {
      const result = await handler(message.params || {});
      this.send({ jsonrpc: "2.0", id: message.id, result: result ?? null });
    } catch (error) {
      this.send({ jsonrpc: "2.0", id: message.id, error: { code: error.code || -32603, message: error.message } });
    }
  }

  send(message) {
    if (this.closed) return;
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  request(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("ACP connection closed."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method, params = {}) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  close(error = null) {
    if (this.closed) return;
    this.closed = true;
    for (const waiting of this.pending.values()) waiting.reject(error || new Error("ACP connection closed."));
    this.pending.clear();
    this.emit("close", error);
  }
}

// Permission option chosen without asking: never a refusal, and "once" before "always".
export function autoPermissionOption(options = []) {
  return options.find((option) => option.kind === "allow_once") || options.find((option) => option.kind === "allow_always") || null;
}

// Ported from T3 Code's provider-acp-registry (MIT, T3 Tools Inc.):
// Copilot keeps failing every prompt with these markers until its process is replaced.
const COPILOT_LOST_SESSION_MARKERS = [
  "session event delivery failed: session not found: ",
  "session lock unavailable during is_session_generation_current: acquisition timed out",
];

export function isAcpLostSessionError(error) {
  if (!error || Number(error.code) !== -32603) return false;
  const haystacks = [error.message, error.data?.details].filter((value) => typeof value === "string");
  return haystacks.some((text) => COPILOT_LOST_SESSION_MARKERS.some((marker) => text.includes(marker)));
}

// Ported from T3 Code's opencodeAcp.ts & ompAcp.ts (MIT, T3 Tools Inc.):
// Extracts choice questions from ACP v1.35+ session/request_elicitation form schemas.
export function extractAcpElicitationChoices(params = {}) {
  if (params?.mode !== "form" || !params?.requestedSchema?.properties) return null;
  const props = params.requestedSchema.properties;
  const questions = [];
  for (const [id, field] of Object.entries(props)) {
    if (!/^q\d+$/.test(id) || !field || field.type !== "string" || !Array.isArray(field.oneOf) || !field.oneOf.length) continue;
    const options = field.oneOf
      .filter((item) => item && typeof item.const === "string" && typeof item.title === "string")
      .map((item) => ({ value: item.const, label: item.title, description: item.description || "" }));
    if (options.length) questions.push({ id, title: String(field.title || field.description || `Question ${questions.length + 1}`), options });
  }
  return questions.length ? questions : null;
}

// ACP usage: turn tokens (PromptResponse.usage) and context window (usage_update), cost if the agent provides it.
export function mergeAcpUsage(previous = {}, { turn = null, update = null } = {}) {
  const next = { ...previous };
  if (turn && Number.isFinite(Number(turn.totalTokens))) {
    next.lastTurn = { totalTokens: Number(turn.totalTokens), inputTokens: Number(turn.inputTokens) || 0, outputTokens: Number(turn.outputTokens) || 0, cachedReadTokens: Number(turn.cachedReadTokens) || 0 };
    next.totalTokens = (Number(previous.totalTokens) || 0) + Number(turn.totalTokens);
  }
  if (update && Number.isFinite(Number(update.used)) && Number(update.size) > 0) {
    next.used = Number(update.used);
    next.size = Number(update.size);
    // ISO 4217 code only: the UI passes it to Intl.NumberFormat.
    const currency = String(update.cost?.currency || "").toUpperCase();
    if (update.cost && Number.isFinite(Number(update.cost.amount)) && /^[A-Z]{3}$/.test(currency)) next.cost = { amount: Number(update.cost.amount), currency };
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

// Noyau view (context gauge) of an ACP bridge state.
export function parseAcpUsage(state) {
  const usage = state?.usage;
  if (!usage) return null;
  const size = Number(usage.size) || null;
  const used = size ? Math.min(size, Number(usage.used) || 0) : null;
  if (!size && !usage.totalTokens) return null;
  return {
    usedTokens: used ?? usage.lastTurn?.totalTokens ?? null,
    remainingTokens: size ? size - used : null,
    contextWindow: size,
    contextPercent: size ? Math.max(0, Math.round(((size - used) / size) * 100)) : null,
    rateRemainingPercent: null,
    rateResetsAt: null,
    cost: usage.cost || null,
    sessionTokens: Number(usage.totalTokens) || null,
    estimated: false,
  };
}

// Cumulative usage per ACP agent (name announced by the agent) from the bridge states.
// The usage_update cost covers the whole session: sessions are summed.
export async function summarizeAcpUsage(root) {
  const files = await fs.readdir(root).catch(() => []);
  const byAgent = new Map();
  for (const name of files.filter((file) => /^[\w.-]+\.json$/.test(file))) {
    const state = await fs.readFile(path.join(root, name), "utf8").then(JSON.parse, () => null);
    if (!state?.sessionId) continue;
    const key = String(state.agent || state.command || "ACP").slice(0, 80);
    const row = byAgent.get(key) || { agent: key, agents: 0, tokens: 0, costs: {}, updatedAt: null };
    row.agents += 1;
    row.tokens += Number(state.usage?.totalTokens) || 0;
    const cost = state.usage?.cost;
    if (cost && /^[A-Z]{3}$/.test(cost.currency) && Number.isFinite(cost.amount)) row.costs[cost.currency] = (row.costs[cost.currency] || 0) + cost.amount;
    if (state.usage?.updatedAt && (!row.updatedAt || state.usage.updatedAt > row.updatedAt)) row.updatedAt = state.usage.updatedAt;
    byAgent.set(key, row);
  }
  return [...byAgent.values()].sort((a, b) => b.tokens - a.tokens);
}
