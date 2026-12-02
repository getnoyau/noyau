// SPDX-License-Identifier: AGPL-3.0-only
// Client ACP (Agent Client Protocol) : JSON-RPC 2.0, un message JSON par ligne sur stdio.
// Spécification : https://agentclientprotocol.com — implémentation propre à Noyau.
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";

export const ACP_PROTOCOL_VERSION = 1;
const MAX_LINE = 32 * 1024 * 1024;

export class AcpError extends Error {
  constructor({ code, message, data } = {}) {
    super(message || `Erreur ACP ${code}`);
    this.code = code;
    this.data = data;
  }
}

// Côté client : on envoie des requêtes à l'agent et on répond aux siennes (permissions, fichiers).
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
    input.on("end", () => this.close(new Error("L'agent ACP a fermé sa sortie.")));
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
    if (!handler) return this.send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Méthode non prise en charge : ${message.method}` } });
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
    if (this.closed) return Promise.reject(new Error("Connexion ACP fermée."));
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
    for (const waiting of this.pending.values()) waiting.reject(error || new Error("Connexion ACP fermée."));
    this.pending.clear();
    this.emit("close", error);
  }
}

// Option de permission choisie sans demander : jamais un refus, et « une fois » avant « toujours ».
export function autoPermissionOption(options = []) {
  return options.find((option) => option.kind === "allow_once") || options.find((option) => option.kind === "allow_always") || null;
}

// Usage ACP : tokens du tour (PromptResponse.usage) et fenêtre de contexte (usage_update), coût si l'agent le donne.
export function mergeAcpUsage(previous = {}, { turn = null, update = null } = {}) {
  const next = { ...previous };
  if (turn && Number.isFinite(Number(turn.totalTokens))) {
    next.lastTurn = { totalTokens: Number(turn.totalTokens), inputTokens: Number(turn.inputTokens) || 0, outputTokens: Number(turn.outputTokens) || 0, cachedReadTokens: Number(turn.cachedReadTokens) || 0 };
    next.totalTokens = (Number(previous.totalTokens) || 0) + Number(turn.totalTokens);
  }
  if (update && Number.isFinite(Number(update.used)) && Number(update.size) > 0) {
    next.used = Number(update.used);
    next.size = Number(update.size);
    // Code ISO 4217 seulement : l'interface le passe à Intl.NumberFormat.
    const currency = String(update.cost?.currency || "").toUpperCase();
    if (update.cost && Number.isFinite(Number(update.cost.amount)) && /^[A-Z]{3}$/.test(currency)) next.cost = { amount: Number(update.cost.amount), currency };
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

// Vue Noyau (jauge de contexte) d'un état de pont ACP.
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

// Usage cumulé par agent ACP (nom annoncé par l'agent) à partir des états du pont.
// Le coût d'usage_update est celui de toute la session : on additionne les sessions.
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
