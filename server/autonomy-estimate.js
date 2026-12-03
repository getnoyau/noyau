// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { refreshExpiredWindow } from "./usage.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { HOURLY, swallow } from "./observability.js";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const BUCKET_MS = 10 * 60_000;
const CHUNK_BYTES = 256 * 1024;
const FULL_SCAN_MS = 10 * 60_000;
// Choix de prudence, pas des mesures: l'interface les présente comme tels.
export const ESTIMATE_POLICY = {
  margin: 1.5,
  // Avant tout cycle réel: le seul cycle mesuré coûtait 2,7 fois la médiane des tours de la machine.
  firstCycleMargin: 3,
  minObservedHours: 6,
  minMessages: 5,
  // Le % fournisseur est un entier: en dessous, le rendement calculé dépend surtout de l'arrondi.
  minUsedPercent: 5,
  minWindowHours: 6,
  maxQuotaAgeHours: 6,
  // Au-delà la mesure de l'agent n'est plus fraîche: aucun cycle ne part dessus.
  maxPassAgeMs: 10 * 60_000,
  minTurns: 10,
  turnWindowMs: WEEK_MS,
  // Rendement de la semaine précédente, utilisé quand la semaine en cours n'en donne pas encore de fiable.
  yieldKeepDays: 30,
};
const MAX_TURNS_PER_FILE = 60;
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const CLAUDE_MODEL_KEY = /haiku|sonnet|opus|fable/i;

// Une réponse Claude occupe plusieurs lignes portant le même id et le même usage: l'appelant déduplique.
export function parseClaudeUsageLine(line) {
  if (!line.includes('"assistant"') || !line.includes('"usage"')) return null;
  let entry;
  try { entry = JSON.parse(line); } catch { return null; }
  const usage = entry?.message?.usage;
  if (entry?.type !== "assistant" || !usage || entry.message.model === "<synthetic>") return null;
  const at = Date.parse(entry.timestamp || "");
  if (!Number.isFinite(at)) return null;
  const input = Number(usage.input_tokens || 0);
  const created = Number(usage.cache_creation_input_tokens || 0);
  const read = Number(usage.cache_read_input_tokens || 0);
  const output = Number(usage.output_tokens || 0);
  const modelId = String(entry.message.model || "").toLowerCase().slice(0, 80) || null;
  return { id: entry.message.id || entry.uuid || null, at, fresh: input + created + output, cached: read, model: modelId?.match(CLAUDE_MODEL_KEY)?.[0] || null, modelId, split: { input, output, cacheWrite: created, cacheRead: read } };
}

// Début d'un tour: message humain côté Claude (un résultat d'outil n'en est pas un).
export function isClaudeTurnStart(line) {
  return line.includes('"type":"user"') && !line.includes('"tool_use_id"') && !line.includes('"isMeta":true') && !line.includes('"isSidechain":true');
}

export function parseCodexTurnLine(line) {
  if (line.includes('"task_started"')) return { start: true };
  if (!line.includes('"turn_context"')) return null;
  try {
    const entry = JSON.parse(line);
    return entry?.type === "turn_context" ? { key: entry.payload?.effort || entry.payload?.collaboration_mode?.settings?.reasoning_effort || null } : null;
  } catch { return null; }
}

// Codex répète ses compteurs cumulés: seul l'écart avec l'événement précédent du fichier est consommé.
export function parseCodexUsageLine(line, previous = null) {
  if (!line.includes('"token_count"')) return null;
  let entry;
  try { entry = JSON.parse(line); } catch { return null; }
  const info = entry?.payload?.type === "token_count" ? entry.payload.info : null;
  if (!info) return null;
  const at = Date.parse(entry.timestamp || "");
  if (!Number.isFinite(at)) return null;
  const counters = (usage) => ({
    input: Number(usage?.input_tokens || 0),
    cached: Number(usage?.cached_input_tokens || 0),
    output: Number(usage?.output_tokens || 0),
  });
  const totals = counters(info.total_token_usage);
  const last = counters(info.last_token_usage);
  const size = (value) => value.input + value.output;
  const restarted = !previous || size(totals) < size(previous);
  const delta = restarted ? last : { input: totals.input - previous.input, cached: totals.cached - previous.cached, output: totals.output - previous.output };
  if (size(delta) <= 0) return { totals, at, fresh: 0, cached: 0 };
  const cached = Math.max(0, delta.cached);
  const split = { input: Math.max(0, delta.input - cached), output: Math.max(0, delta.output), cacheWrite: 0, cacheRead: cached };
  return { totals, at, fresh: split.input + split.output, cached, split };
}

// Conso réellement ajoutée par une ligne, une seule fois par réponse. state: { provider, previous }, seen: id -> tokens neufs déjà comptés.
export function usageFromLine(line, state, seen) {
  if (state.provider === "claude") {
    const parsed = parseClaudeUsageLine(line);
    if (!parsed) return null;
    const known = parsed.id ? seen.get(parsed.id) : undefined;
    if (known === undefined) {
      if (parsed.id) seen.set(parsed.id, parsed.fresh);
      return { at: parsed.at, fresh: parsed.fresh, cached: parsed.cached, messages: 1, model: parsed.model, modelId: parsed.modelId, split: parsed.split };
    }
    if (parsed.fresh <= known) return null;
    // La dernière ligne d'une réponse porte le total de sortie, les précédentes un cumul partiel.
    seen.set(parsed.id, parsed.fresh);
    return { at: parsed.at, fresh: parsed.fresh - known, cached: 0, messages: 0, model: parsed.model, modelId: parsed.modelId, split: { input: 0, output: parsed.fresh - known, cacheWrite: 0, cacheRead: 0 } };
  }
  const parsed = parseCodexUsageLine(line, state.previous);
  if (!parsed) return null;
  state.previous = parsed.totals;
  return parsed.fresh || parsed.cached ? { at: parsed.at, fresh: parsed.fresh, cached: parsed.cached, messages: 1, model: null, modelId: state.model || null, split: parsed.split } : null;
}

const sumInto = (buckets, at, fresh, cached, messages) => {
  const key = at - (at % BUCKET_MS);
  const bucket = buckets.get(key) || { fresh: 0, cached: 0, messages: 0 };
  bucket.fresh += fresh;
  bucket.cached += cached;
  bucket.messages += messages;
  buckets.set(key, bucket);
};

export function sumBuckets(buckets, since) {
  const total = { fresh: 0, cached: 0, messages: 0 };
  for (const [key, bucket] of buckets) {
    if (key + BUCKET_MS <= since) continue;
    total.fresh += bucket.fresh;
    total.cached += bucket.cached;
    total.messages += bucket.messages;
  }
  return total;
}

// Fenêtre hebdo du compte telle que relevée par les services de quota.
export function weeklyWindow(provider, quota, now = Date.now()) {
  const raw = provider === "claude" ? quota?.sevenDay : quota?.windows?.find((item) => Number(item.windowMinutes) >= 8640);
  const window = refreshExpiredWindow(raw, now);
  const resetsAt = Date.parse(window?.resetsAt || "");
  if (!window || !Number.isFinite(resetsAt) || !Number.isFinite(Number(window.remainingPercent))) return null;
  const minutes = Number(window.windowMinutes) || 10080;
  return { usedPercent: 100 - Number(window.remainingPercent), start: resetsAt - minutes * 60_000, resetsAt, updatedAt: Date.parse(quota?.updatedAt || "") || null };
}

// Rendement = tokens consommés par % de limite. Deux lectures car le poids du cache n'est pas publié.
export function providerYield(window, usage, now = Date.now(), policy = ESTIMATE_POLICY) {
  if (!window) return { reason: "no-quota" };
  if (window.updatedAt && now - window.updatedAt > policy.maxQuotaAgeHours * 3_600_000) return { reason: "stale-quota" };
  if (now - window.start < policy.minWindowHours * 3_600_000) return { reason: "window-young" };
  if (window.usedPercent < policy.minUsedPercent) return { reason: "low-usage" };
  if (!usage?.fresh) return { reason: "no-tokens" };
  // Pourcentage arrondi: on prend sa borne haute, donc le rendement le plus bas possible.
  const percent = window.usedPercent + 0.5;
  return { usedPercent: window.usedPercent, freshPerPercent: usage.fresh / percent, allPerPercent: (usage.fresh + usage.cached) / percent };
}

// Rendement de la semaine en cours, sinon le dernier rendement fiable gardé sur disque.
export function budgetYieldFor(provider, window, usage, saved, now = Date.now(), policy = ESTIMATE_POLICY) {
  if (!window) return { reason: "no-quota" };
  const current = providerYield(window, usage, now, policy);
  if (!current.reason) return { ...current, source: "week" };
  if (current.reason === "stale-quota") return current;
  const kept = saved?.[provider];
  if (kept && now - Date.parse(kept.at) < policy.yieldKeepDays * DAY_MS) return { ...kept, source: "previous", savedAt: kept.at };
  return current;
}

// Conversion prudente: sans poids connu pour le cache, la lecture la plus défavorable.
export function usagePercent(usage, value) {
  return Math.max(usage.fresh / value.freshPerPercent, (usage.fresh + usage.cached) / value.allPerPercent);
}

export function projectAgent({ usage, observedMs, yields, policy = ESTIMATE_POLICY }) {
  const hours = observedMs / 3_600_000;
  const base = { measured: { tokens: usage.fresh + usage.cached, freshTokens: usage.fresh, messages: usage.messages, hours }, margin: policy.margin, policy: { minObservedHours: policy.minObservedHours, minMessages: policy.minMessages } };
  if (hours < policy.minObservedHours) return { ...base, status: "insufficient", reason: "observation" };
  if (usage.messages < policy.minMessages) return { ...base, status: "insufficient", reason: "activity" };
  const scale = (WEEK_MS / observedMs) * policy.margin;
  const projected = { fresh: usage.fresh * scale, all: (usage.fresh + usage.cached) * scale };
  const providers = {};
  for (const [provider, value] of Object.entries(yields)) {
    // Sans poids connu pour le cache, on retient la lecture qui donne le pourcentage le plus élevé.
    providers[provider] = value.reason ? { percent: null, reason: value.reason } : { percent: Math.ceil(Math.max(projected.fresh / value.freshPerPercent, projected.all / value.allPerPercent)), usedPercent: value.usedPercent };
  }
  return { ...base, status: "ok", projectedTokens: Math.round(projected.all), providers };
}

export class AutonomyEstimator {
  constructor({
    claudeRoot = path.join(os.homedir(), ".claude", "projects"),
    codexRoot = path.join(os.homedir(), ".codex", "sessions"),
    quota = () => null,
    now = () => Date.now(),
    policy = ESTIMATE_POLICY,
    fullScanMs = FULL_SCAN_MS,
    yieldFile = null,
  } = {}) {
    Object.assign(this, { roots: { claude: claudeRoot, codex: codexRoot }, quota, now, policy, fullScanMs, yieldFile });
    this.savedYields = {};
    this.yieldsLoaded = false;
    this.lastPassAt = 0;
    this.turnCache = new Map();
    this.files = new Map();
    this.seen = new Map();
    this.starts = { claude: null, codex: null };
    this.lastFullAt = 0;
    this.scanning = null;
    this.lastScan = null;
    this.results = new Map();
  }

  // Lecture par morceaux en await: l'event loop reste libre, seul ce qui a été ajouté au fichier est relu.
  async scanFile(file, provider) {
    let state = this.files.get(file);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return;
    if (state && stat.size === state.size && stat.mtimeMs === state.mtimeMs) return;
    if (!state || stat.size < state.offset) {
      state = { provider, size: 0, mtimeMs: 0, offset: 0, previous: null, buckets: new Map(), turns: [], subagent: file.includes(`${path.sep}subagents${path.sep}`) };
      this.files.set(file, state);
    }
    const handle = await fs.open(file, "r").catch(() => null);
    if (!handle) return;
    try {
      let position = state.offset;
      let carry = Buffer.alloc(0);
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, position);
        if (!bytesRead) break;
        position += bytesRead;
        carry = carry.length ? Buffer.concat([carry, buffer.subarray(0, bytesRead)]) : Buffer.from(buffer.subarray(0, bytesRead));
        const end = carry.lastIndexOf(10);
        if (end < 0) continue;
        this.consume(carry.subarray(0, end).toString("utf8"), state);
        state.offset += end + 1;
        carry = carry.subarray(end + 1);
      }
      state.size = stat.size;
      state.mtimeMs = stat.mtimeMs;
    } finally {
      await handle.close();
    }
  }

  consume(text, state) {
    for (const line of text.split("\n")) {
      if (state.provider === "claude") {
        if (isClaudeTurnStart(line)) this.openTurn(state);
      } else {
        const turn = parseCodexTurnLine(line);
        if (turn?.start) this.openTurn(state);
        if (turn?.key) state.turnKey = turn.key;
      }
      const usage = usageFromLine(line, state, this.seen);
      if (!usage) continue;
      sumInto(state.buckets, usage.at, usage.fresh, usage.cached, usage.messages);
      this.addToTurn(state, usage.at, usage.fresh, usage.cached, state.provider === "claude" ? usage.model : state.turnKey || null);
    }
  }

  openTurn(state) {
    state.openTurn = null;
  }

  // Un sous-agent appartient au tour de son parent: compté à part il ferait baisser la médiane.
  addToTurn(state, at, fresh, cached, key) {
    if (state.subagent) return;
    if (!state.openTurn) {
      state.openTurn = { at, fresh: 0, cached: 0, key };
      state.turns.push(state.openTurn);
      if (state.turns.length > MAX_TURNS_PER_FILE) state.turns.shift();
    }
    state.openTurn.fresh += fresh;
    state.openTurn.cached += cached;
    if (key) state.openTurn.key = key;
  }

  async jsonlFiles(root, since) {
    let entries = [];
    try { entries = await fs.readdir(root, { recursive: true }); } catch { return []; }
    const files = [];
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry.endsWith(".jsonl")) continue;
      const file = path.join(root, entry);
      const stat = await fs.stat(file).catch(() => null);
      if (stat && stat.mtimeMs >= since) files.push(file);
    }
    return files;
  }

  windows(now = this.now()) {
    return { claude: weeklyWindow("claude", this.quota("claude"), now), codex: weeklyWindow("codex", this.quota("codex"), now) };
  }

  // Tâche de fond, jamais appelée depuis une requête. Une seule passe à la fois.
  refresh({ agents = [], force = false } = {}) {
    if (this.scanning) return this.scanning;
    this.scanning = this.runRefresh(agents, force).finally(() => { this.scanning = null; });
    return this.scanning;
  }

  async runRefresh(agents, force) {
    const startedAt = this.now();
    const windows = this.windows(startedAt);
    const full = force || startedAt - this.lastFullAt >= this.fullScanMs;
    if (full) {
      for (const provider of ["claude", "codex"]) {
        const start = windows[provider]?.start ?? null;
        // Nouvelle semaine: on repart à zéro plutôt que de garder des compteurs devenus inutiles.
        if (start !== this.starts[provider]) {
          for (const [file, state] of this.files) if (state.provider === provider) this.files.delete(file);
          if (provider === "claude") this.seen.clear();
          this.starts[provider] = start;
        }
        for (const file of await this.jsonlFiles(this.roots[provider], start ?? startedAt - WEEK_MS)) await this.scanFile(file, provider);
      }
      this.lastFullAt = this.now();
      this.lastScan = { at: new Date(this.lastFullAt).toISOString(), ms: this.lastFullAt - startedAt, files: this.files.size };
    }
    // Fichiers de l'agent à chaque passe: son compteur suit sa conversation sans attendre la passe complète.
    for (const agent of agents) for (const [file, provider] of await this.agentFiles(agent)) await this.scanFile(file, provider);
    this.results.clear();
    this.turnCache.clear();
    await this.rememberYields(startedAt);
    this.lastPassAt = this.now();
  }

  // Dernier rendement fiable par IA, sur disque: un redémarrage ou un début de semaine ne doit pas bloquer les missions.
  async rememberYields(now) {
    if (!this.yieldFile) return;
    if (!this.yieldsLoaded) {
      this.savedYields = (await readJsonFile(this.yieldFile, {}).catch(() => ({}))) || {};
      this.yieldsLoaded = true;
    }
    if (!this.lastScan) return;
    let changed = false;
    for (const [provider, value] of Object.entries(this.yields(now))) {
      if (value.reason) continue;
      this.savedYields[provider] = { freshPerPercent: value.freshPerPercent, allPerPercent: value.allPerPercent, at: new Date(now).toISOString() };
      changed = true;
    }
    if (!changed) return;
    await writeJsonAtomic(this.yieldFile, this.savedYields, { space: 0, newline: false, mode: 0o644 }).catch(swallow("autonomy.yields.save", { repeatMs: HOURLY }));
  }

  budgetYield(provider, now = this.now()) {
    const window = this.windows(now)[provider];
    return budgetYieldFor(provider, window, window ? this.providerUsage(provider, window.start) : null, this.savedYields, now, this.policy);
  }

  toPercent(usage, value) {
    return usagePercent(usage, value);
  }

  // Conso MESURÉE de l'agent sur la semaine fournisseur. Tout doute renvoie unmeasurable: l'appelant ne lance rien.
  measure(autonomy, provider, now = this.now()) {
    if (!this.lastScan || !this.lastPassAt || !this.yieldsLoadedOrUnused()) return { status: "unmeasurable", reason: "pending" };
    if (now - this.lastPassAt > this.policy.maxPassAgeMs) return { status: "unmeasurable", reason: "scan-old" };
    const window = this.windows(now)[provider];
    if (!window) return { status: "unmeasurable", reason: "no-quota" };
    const value = this.budgetYield(provider, now);
    if (value.reason) return { status: "unmeasurable", reason: value.reason };
    const usage = this.agentUsage(autonomy, window.start, provider);
    return { status: "ok", percent: Math.ceil(this.toPercent(usage, value) * 10) / 10, tokens: usage.fresh + usage.cached, messages: usage.messages, resetsAt: new Date(window.resetsAt).toISOString(), yieldSource: value.source, measuredAt: new Date(this.lastPassAt).toISOString() };
  }

  yieldsLoadedOrUnused() {
    return !this.yieldFile || this.yieldsLoaded;
  }

  // Compteurs cumulés de l'agent: l'écart entre deux relevés donne la conso exacte d'un cycle, sans la granularité des tranches.
  snapshot(autonomy) {
    return { claude: this.agentUsage(autonomy, 0, "claude"), codex: this.agentUsage(autonomy, 0, "codex") };
  }

  cycleUsage(autonomy, before, provider) {
    const after = this.agentUsage(autonomy, 0, provider);
    const start = before?.[provider] || { fresh: 0, cached: 0, messages: 0 };
    // Nouvelle semaine pendant le cycle: les compteurs sont repartis de zéro, le relevé de départ n'a plus de sens.
    if (after.fresh < start.fresh) return after;
    return { fresh: after.fresh - start.fresh, cached: Math.max(0, after.cached - start.cached), messages: Math.max(0, after.messages - start.messages) };
  }

  usageToPercent(usage, provider, now = this.now()) {
    const value = this.budgetYield(provider, now);
    return value.reason ? null : Math.ceil(this.toPercent(usage, value) * 10) / 10;
  }

  // Médiane des tours récents de la machine, du même cran si l'échantillon suffit. Mise en cache par passe.
  turnMedian(provider, key, now = this.now()) {
    const cacheKey = `${provider}:${key || ""}`;
    if (this.turnCache.has(cacheKey)) return this.turnCache.get(cacheKey);
    const since = now - this.policy.turnWindowMs;
    const turns = [];
    for (const state of this.files.values()) if (state.provider === provider) for (const turn of state.turns || []) if (turn.at >= since && turn.fresh + turn.cached > 0) turns.push(turn);
    const same = turns.filter((turn) => key && turn.key === key);
    const pool = same.length >= this.policy.minTurns ? same : turns;
    const value = pool.length >= this.policy.minTurns
      ? { fresh: median(pool.map((turn) => turn.fresh)), cached: median(pool.map((turn) => turn.cached)), samples: pool.length, scope: pool === same ? "level" : "all" }
      : { samples: pool.length, needed: this.policy.minTurns };
    this.turnCache.set(cacheKey, value);
    return value;
  }

  // Lecture du cache uniquement: appelée à chaque changement de formulaire.
  missionEstimate({ assistant, levelKey = null, cadenceHours, cycles = [], cap = null, now = this.now() }) {
    if (!this.lastScan) return { status: "pending" };
    const cyclesPerWeek = 168 / cadenceHours;
    const own = cycles.filter((cycle) => cycle.provider === assistant && cycle.tokens > 0);
    const base = own.length
      ? { kind: "agent", samples: own.length, fresh: own.reduce((sum, cycle) => sum + cycle.freshTokens, 0) / own.length, cached: own.reduce((sum, cycle) => sum + (cycle.tokens - cycle.freshTokens), 0) / own.length }
      : { kind: "machine", ...this.turnMedian(assistant, levelKey, now) };
    const margin = base.kind === "machine" ? this.policy.firstCycleMargin : this.policy.margin;
    const common = { assistant, cyclesPerWeek: Math.round(cyclesPerWeek * 10) / 10, margin, cap };
    if (base.fresh === undefined) return { ...common, status: "insufficient", reason: "turns", samples: base.samples, needed: base.needed };
    const value = this.budgetYield(assistant, now);
    if (value.reason) return { ...common, status: "insufficient", reason: value.reason, base: { kind: base.kind, samples: base.samples, scope: base.scope || null } };
    const perCycle = { fresh: base.fresh, cached: base.cached };
    return {
      ...common,
      status: "ok",
      percent: Math.ceil(this.toPercent(perCycle, value) * cyclesPerWeek * margin),
      tokensPerCycle: Math.round(base.fresh + base.cached),
      base: { kind: base.kind, samples: base.samples, scope: base.scope || null },
      yieldSource: value.source,
    };
  }

  // Un fil Codex récent n'est connu qu'à la passe complète: son compteur doit suivre le cycle sans attendre.
  async codexFile(thread, now = this.now()) {
    for (const days of [0, 1]) {
      const date = new Date(now - days * DAY_MS);
      const directory = path.join(this.roots.codex, String(date.getFullYear()), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0"));
      const match = (await fs.readdir(directory).catch(() => [])).find((name) => name.endsWith(`${thread}.jsonl`));
      if (match) return path.join(directory, match);
    }
    return null;
  }

  async agentFiles(agent) {
    const files = [];
    for (const transcript of agent.sources?.claude || []) {
      files.push([transcript, "claude"]);
      const directory = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
      for (const entry of await fs.readdir(directory).catch(() => [])) if (entry.endsWith(".jsonl")) files.push([path.join(directory, entry), "claude"]);
    }
    for (const thread of agent.sources?.codex || []) {
      const known = [...this.files].filter(([file, state]) => state.provider === "codex" && file.endsWith(`${thread}.jsonl`)).map(([file]) => [file, "codex"]);
      if (known.length) files.push(...known);
      else {
        const found = await this.codexFile(thread);
        if (found) files.push([found, "codex"]);
      }
    }
    return files;
  }

  agentUsage(agent, since, onlyProvider = null) {
    const total = { fresh: 0, cached: 0, messages: 0 };
    const add = (state) => {
      const part = sumBuckets(state.buckets, since);
      total.fresh += part.fresh;
      total.cached += part.cached;
      total.messages += part.messages;
    };
    const claude = agent.sources?.claude || [];
    const prefixes = claude.map((transcript) => `${transcript.replace(/\.jsonl$/, "")}${path.sep}`);
    const threads = agent.sources?.codex || [];
    for (const [file, state] of this.files) {
      if (onlyProvider && state.provider !== onlyProvider) continue;
      if (state.provider === "claude" ? claude.includes(file) || prefixes.some((prefix) => file.startsWith(prefix)) : threads.some((thread) => file.endsWith(`${thread}.jsonl`))) add(state);
    }
    return total;
  }

  providerUsage(provider, since) {
    const total = { fresh: 0, cached: 0, messages: 0 };
    for (const state of this.files.values()) {
      if (state.provider !== provider) continue;
      const part = sumBuckets(state.buckets, since);
      total.fresh += part.fresh;
      total.cached += part.cached;
      total.messages += part.messages;
    }
    return total;
  }

  yields(now = this.now()) {
    const windows = this.windows(now);
    return Object.fromEntries(Object.entries(windows).map(([provider, window]) => [provider, window ? providerYield(window, this.providerUsage(provider, window.start), now, this.policy) : { reason: "no-quota" }]));
  }

  // Lecture synchrone du cache, appelée à chaque poll: aucun accès disque.
  estimate(id, autonomy) {
    if (!this.lastScan) return { status: "pending" };
    const cached = this.results.get(id);
    const now = this.now();
    if (cached && now - cached.at < 60_000) return cached.value;
    const started = Date.parse(autonomy?.enabledAt || "") || now;
    const since = Math.max(started, now - WEEK_MS);
    const paused = Number(autonomy?.pausedMs || 0) + (autonomy?.pausedAt ? Math.max(0, now - Date.parse(autonomy.pausedAt)) : 0);
    const observedMs = Math.max(1, now - since - paused);
    const value = {
      ...projectAgent({ usage: this.agentUsage(autonomy, since), observedMs, yields: this.yields(now), policy: this.policy }),
      scannedAt: this.lastScan.at,
    };
    this.results.set(id, { at: now, value });
    return value;
  }
}
