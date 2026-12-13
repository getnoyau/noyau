// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { budgetYieldFor, usagePercent, weeklyWindow } from "./autonomy-estimate.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const SCAN_EVERY_MS = 5 * 60_000;
const QUERY_TIMEOUT_MS = 20_000;
const IDLE_WORKER_MS = 30_000;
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

// sessions.json only has the current transcript: each link seen is kept here forever, including after the agent is deleted.
export class QuotaLinks {
  constructor({ file = null, now = () => Date.now(), debounceMs = 2000 } = {}) {
    Object.assign(this, { file, now, debounceMs });
    this.data = { agents: {}, links: {} };
    this.dirty = false;
    this.timer = null;
  }

  async load() {
    if (!this.file) return;
    const saved = await readJsonFile(this.file, null).catch(() => null);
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
    // A migrated entry keeps its name but does not replace the live session.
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

  // Agents removed from sessions.json stay known, marked as such.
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

  // The shared memory knows the project and profile of agents that vanished from all the other files.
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
    await writeJsonAtomic(this.file, this.data, { space: 0, newline: false, dirMode: 0o700 });
  }
}

export class QuotaStatsService {
  constructor({ links, scanner = {}, intervalMs = SCAN_EVERY_MS, idleMs = IDLE_WORKER_MS, onScan = null }) {
    Object.assign(this, { links, scanner, intervalMs, idleMs, onScan });
    this.worker = null;
    this.pending = new Map();
    this.nextId = 1;
    this.timer = null;
    this.scanPromise = null;
    this.idleTimer = null;
    this.saved = false;
  }

  ensureWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./quota-stats-worker.js", import.meta.url), { workerData: this.scanner, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    this.worker = worker;
    worker.unref();
    worker.on("message", ({ id, result, error }) => {
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      clearTimeout(request.timer);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
      this.releaseWhenIdle();
    });
    const fail = (error) => {
      // A released worker exits after its replacement may have started.
      if (this.worker !== worker) return;
      this.worker = null;
      for (const request of this.pending.values()) {
        clearTimeout(request.timer);
        request.reject(error instanceof Error ? error : new Error("Stats worker stopped."));
      }
      this.pending.clear();
    };
    worker.on("error", fail);
    worker.on("exit", fail);
    return this.worker;
  }

  // The state holds about 200 MB and is only needed for a second every few minutes. It is on disk once a scan
  // succeeds: the next request reloads it.
  releaseWhenIdle() {
    clearTimeout(this.idleTimer);
    if (!this.worker || !this.saved || this.pending.size || this.scanPromise) return;
    this.idleTimer = setTimeout(() => {
      const worker = this.worker;
      if (!worker || !this.saved || this.pending.size || this.scanPromise) return;
      this.worker = null;
      void worker.terminate();
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  request(type, payload, timeoutMs = null) {
    clearTimeout(this.idleTimer);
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
    this.saved = false;
    this.scanPromise = this.request("scan").then((result) => {
      this.saved = Boolean(this.scanner.stateDir);
      return result;
    }).finally(() => {
      this.scanPromise = null;
      this.releaseWhenIdle();
    });
    return this.scanPromise;
  }

  models({ from, to }) {
    return this.request("models", { from, to }, QUERY_TIMEOUT_MS);
  }

  query({ from, to }) {
    return this.request("query", { from, to, registry: this.links.data }, QUERY_TIMEOUT_MS);
  }

  // Same formulas as the mission ceilings, on this thread's aggregate: no estimator scan from a request.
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
    clearTimeout(this.idleTimer);
    await this.worker?.terminate();
  }
}

const zero = () => ({ fresh: 0, cached: 0, messages: 0, agents: 0 });

// A profile only receives its agents: the rest exists for it only as an unnamed sum.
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

// Order of magnitude in % of weekly limit, via the measured yield. Without a reliable yield: no figure, just the reason.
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
