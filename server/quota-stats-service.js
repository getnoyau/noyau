// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { budgetYieldFor, usagePercent, weeklyWindow } from "./autonomy-estimate.js";

const SCAN_EVERY_MS = 5 * 60_000;
const QUERY_TIMEOUT_MS = 20_000;
const PERIOD_MS = { "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000, "90d": 90 * 86_400_000 };
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const localDay = (value, endOfDay) => {
  const match = String(value || "").match(DATE);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + (endOfDay ? 1 : 0));
  return Number.isNaN(date.getTime()) ? null : date.getTime();
};

export function parseQuotaPeriod(query = {}, now = Date.now()) {
  if (query.from || query.to) {
    const from = localDay(query.from, false);
    const to = localDay(query.to, true);
    if (from === null || to === null || from >= to) return null;
    return { period: "custom", from, to: Math.min(to, now) };
  }
  const period = PERIOD_MS[query.period] ? query.period : "7d";
  return { period, from: now - PERIOD_MS[period], to: now };
}

// sessions.json n'a que le transcript courant: chaque lien vu est gardé ici pour toujours, y compris après suppression de l'agent.
export class QuotaLinks {
  constructor({ file = null, now = () => Date.now(), debounceMs = 2000 } = {}) {
    Object.assign(this, { file, now, debounceMs });
    this.data = { agents: {}, links: {} };
    this.dirty = false;
    this.timer = null;
  }

  async load() {
    if (!this.file) return;
    const saved = await fs.readFile(this.file, "utf8").then(JSON.parse).catch(() => null);
    if (saved?.agents && saved?.links) this.data = saved;
  }

  link(key, agentId) {
    if (this.data.links[key] === agentId) return;
    this.data.links[key] = agentId;
    this.dirty = true;
  }

  observe(sessionId, metadata, { archived = false } = {}) {
    if (!metadata || metadata.assistant === "shell") return;
    const agentId = metadata.agentId || sessionId;
    const previous = this.data.agents[agentId] || {};
    const aliases = [...new Set([...(previous.aliases || []), sessionId, ...(metadata.agentAliases || [])])].filter((alias) => alias !== agentId).sort();
    // Une entrée migrée garde son nom mais ne remplace pas la session vivante.
    const stale = archived || Boolean(metadata.migratedTo);
    const created = [previous.createdAt, metadata.createdAt].filter(Boolean).sort()[0] || null;
    const next = {
      name: metadata.name || previous.name || null,
      aliases,
      profileId: metadata.profileId ?? previous.profileId ?? null,
      projectId: metadata.projectId ?? previous.projectId ?? null,
      shared: Boolean(metadata.shared),
      cwd: metadata.cwd || previous.cwd || null,
      createdAt: created,
      sessionId: stale ? previous.sessionId || null : sessionId,
      archived: archived || (metadata.migratedTo ? Boolean(previous.archived) : false),
      lastSeenAt: archived ? metadata.archivedAt || previous.lastSeenAt || null : metadata.migratedTo ? previous.lastSeenAt || null : new Date(this.now()).toISOString(),
    };
    const { lastSeenAt: _ignored, ...comparable } = next;
    const { lastSeenAt: _before, ...before } = previous;
    if (JSON.stringify(comparable) !== JSON.stringify(before)) this.dirty = true;
    this.data.agents[agentId] = next;
    const transcripts = [metadata.transcriptPath, ...(metadata.autonomy?.sources?.claude || [])].filter(Boolean);
    for (const transcript of transcripts) this.link(`claude:${path.basename(String(transcript), ".jsonl")}`, agentId);
    if (metadata.agentSessionId) this.link(`${metadata.assistant === "antigravity" ? "antigravity" : "claude"}:${metadata.agentSessionId}`, agentId);
    if (metadata.threadId) this.link(`codex:${metadata.threadId}`, agentId);
    for (const thread of metadata.autonomy?.sources?.codex || []) this.link(`codex:${thread}`, agentId);
    if (metadata.conversationId) this.link(`antigravity:${metadata.conversationId}`, agentId);
    this.schedule();
  }

  // Les agents retirés de sessions.json restent connus, marqués comme tels.
  sync(sessions, archives = []) {
    const alive = new Set();
    for (const [id, metadata] of Object.entries(sessions)) {
      this.observe(id, metadata);
      if (!metadata?.migratedTo) alive.add(metadata?.agentId || id);
    }
    for (const entry of archives) if (!alive.has(entry.agentId || entry.id)) this.observe(entry.id, entry, { archived: true });
    for (const [id, agent] of Object.entries(this.data.agents)) {
      if (!alive.has(id) && !agent.archived) {
        agent.archived = true;
        this.dirty = true;
      }
    }
    this.schedule();
  }

  // La mémoire commune connaît le projet et le profil d'agents disparus de tous les autres fichiers.
  async importMemory(root) {
    const names = await fs.readdir(root).catch(() => []);
    for (const name of names) {
      const scopes = await fs.readdir(path.join(root, name)).catch(() => []);
      for (const scope of scopes) {
        const memory = await fs.readFile(path.join(root, name, scope, "memory.json"), "utf8").then(JSON.parse).catch(() => null);
        const id = memory?.agentId;
        if (!id || this.data.agents[id] || Object.values(this.data.agents).some((agent) => agent.aliases?.includes(id))) continue;
        this.data.agents[id] = { name: null, aliases: [], profileId: memory.scope?.profileId || null, projectId: memory.scope?.projectId || null, shared: false, cwd: memory.scope?.cwd || null, createdAt: null, sessionId: null, archived: true, lastSeenAt: memory.updatedAt || null };
        this.dirty = true;
      }
    }
    this.schedule();
  }

  schedule() {
    if (!this.dirty || !this.file || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.debounceMs);
    this.timer.unref?.();
  }

  async flush() {
    if (!this.dirty || !this.file) return;
    this.dirty = false;
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(this.data), { mode: 0o600 });
    await fs.rename(temporary, this.file);
  }
}

export class QuotaStatsService {
  constructor({ links, scanner = {}, intervalMs = SCAN_EVERY_MS, onScan = null }) {
    Object.assign(this, { links, scanner, intervalMs, onScan });
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.timer = null;
    this.scanPromise = null;
  }

  ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL("./quota-stats-worker.js", import.meta.url), { workerData: this.scanner, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    this.worker.unref();
    this.worker.on("message", ({ id, result, error }) => {
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      clearTimeout(request.timer);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
    });
    const fail = (error) => {
      this.worker = null;
      for (const request of this.pending.values()) {
        clearTimeout(request.timer);
        request.reject(error instanceof Error ? error : new Error("Thread de stats arrêté."));
      }
      this.pending.clear();
    };
    this.worker.on("error", fail);
    this.worker.on("exit", fail);
    return this.worker;
  }

  request(type, payload, timeoutMs = null) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const entry = { resolve, reject, timer: null };
      if (timeoutMs) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error("Stats de quotas indisponibles pour le moment."));
        }, timeoutMs);
        entry.timer.unref?.();
      }
      this.pending.set(id, entry);
      this.ensureWorker().postMessage({ id, type, payload });
    });
  }

  scan() {
    if (this.scanPromise) return this.scanPromise;
    this.onScan?.();
    this.scanPromise = this.request("scan").finally(() => { this.scanPromise = null; });
    return this.scanPromise;
  }

  models({ from, to }) {
    return this.request("models", { from, to }, QUERY_TIMEOUT_MS);
  }

  query({ from, to }) {
    return this.request("query", { from, to, registry: this.links.data }, QUERY_TIMEOUT_MS);
  }

  // Mêmes formules que les plafonds de mission, sur l'agrégat de ce thread: aucun scan de l'estimateur depuis une requête.
  async yields({ quota, savedFile = null, now = Date.now() }) {
    const saved = savedFile ? await fs.readFile(savedFile, "utf8").then(JSON.parse).catch(() => ({})) : {};
    const result = {};
    for (const provider of ["claude", "codex"]) {
      const window = weeklyWindow(provider, quota(provider), now);
      const week = window ? await this.query({ from: window.start, to: now }) : null;
      result[provider] = budgetYieldFor(provider, window, week?.providers?.[provider]?.totals || null, saved, now);
    }
    return result;
  }

  start({ delayMs = 30_000 } = {}) {
    const run = () => this.scan().catch((error) => console.warn(`[quota-stats] scan: ${error.message}`));
    setTimeout(run, delayMs).unref?.();
    this.timer = setInterval(run, this.intervalMs);
    this.timer.unref?.();
  }

  async stop() {
    clearInterval(this.timer);
    await this.worker?.terminate();
  }
}

const zero = () => ({ fresh: 0, cached: 0, messages: 0, agents: 0 });

// Un profil ne reçoit que ses agents: le reste n'existe pour lui que sous forme d'une somme sans nom.
export function filterQuotaStats(result, { isAgentVisible, canSeeFolders }) {
  if (result.status !== "ok") return result;
  const providers = {};
  for (const [id, provider] of Object.entries(result.providers)) {
    const hidden = zero();
    const rows = [];
    for (const row of provider.rows) {
      if (isAgentVisible(row)) {
        rows.push(row);
        continue;
      }
      hidden.fresh += row.fresh;
      hidden.cached += row.cached;
      hidden.messages += row.messages;
      hidden.agents += 1;
    }
    const outside = canSeeFolders ? provider.outside : { fresh: provider.outside.fresh, cached: provider.outside.cached, messages: provider.outside.messages, folders: [], foldersHidden: provider.outside.folders.length };
    providers[id] = { ...provider, rows, hidden, outside };
  }
  return { ...result, providers, proxy: canSeeFolders ? result.proxy : { ...result.proxy, workdir: null } };
}

// Ordre de grandeur en % de limite hebdo, via le rendement mesuré. Sans rendement fiable: aucun chiffre, juste la raison.
export function addQuotaEstimates(result, yields) {
  if (result.status !== "ok") return result;
  const providers = { ...result.providers };
  for (const id of ["claude", "codex"]) {
    const value = yields[id] || { reason: "no-quota" };
    if (value.reason) {
      providers[id] = { ...providers[id], estimate: { available: false, reason: value.reason } };
      continue;
    }
    const percent = (usage) => Math.round(usagePercent(usage, value) * 10) / 10;
    const provider = providers[id];
    providers[id] = {
      ...provider,
      estimate: { available: true, source: value.source, savedAt: value.savedAt || null, percent: percent(provider.totals), freshPerPercent: Math.round(value.freshPerPercent), allPerPercent: Math.round(value.allPerPercent) },
      rows: provider.rows.map((row) => ({ ...row, percent: percent(row) })),
      outside: { ...provider.outside, percent: percent(provider.outside) },
    };
  }
  providers.antigravity = { ...providers.antigravity, estimate: { available: false, reason: "no-yield" } };
  return { ...result, providers };
}
