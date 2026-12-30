// SPDX-License-Identifier: AGPL-3.0-only
// Project map: agents, services, timers, crons, modules and APIs, read-only. Names and statuses only.
import { TranscriptCache } from "./transcript-cache.js";
import fs from "node:fs/promises";
import path from "node:path";
import { describeCalendar, describeCron, nextCronRun } from "./schedule-text.js";
import { diffInventories, scanDirs, sheetPrompt } from "./map-scanner.js";
import { COSTS, LIFECYCLES, SCRIPT_FILE, ZONES, clip, execArgv, hash, normalizeMapConfig, parseCronListing, parseCrontab, parseProdStatus, parseUnitShow, redact, scriptName, slug, systemdTime, topDir, unitStatus } from "./map-sources.js";
import { cleanText, conversationEvents, creatorOf, mayHoldMessage, parseTranscriptLine } from "./transcript-events.js";
import { readAppendedLines, readHead } from "./platform/file-range.js";
import { setBounded } from "./platform/bounded-map.js";
import platform from "./platform/index.js";
import { MapGraph, applyOverrides, mapKpis, markPaid, summarizeChats, weighActivity } from "./map-graph.js";
import { DIFFUSION_UNIT, SCAN_SHEET_SOURCE, addDeclaredApis, addDeclaredLinks, addProviderNode, agentNode, declaredNode, moduleNodeOf, remoteCronNode, triggersOf } from "./map-nodes.js";
import { folderAccess } from "./platform/protected-folders.js";

export { redact };

const WINDOWS = { "24h": 86_400_000, "7d": 7 * 86_400_000 };
const SNAPSHOT_TTL_MS = 30_000;
const PROD_STATUS_TTL_MS = 5 * 60_000;
const CRON_LIST_TTL_MS = 10 * 60_000;
const ARCHIVE_RECENT_MS = 7 * 86_400_000;
const TRANSCRIPT_TAIL_BYTES = 8 * 1024 * 1024;
const EXCHANGE_TTL_MS = 4_000;
const EXCHANGE_TEXT_CHARS = 8000;
const EXCHANGE_LIMIT = 300;
// Snapshot and exchange caches are keyed by viewer (two profiles with the same projects still have private agents), project, window and visible projects: bounded so many accounts cannot grow them forever.
const CACHE_KEYS_LIMIT = 64;
// How long a map build waits for a module status action before drawing without it.
const ACTION_WAIT_MS = 8000;
const MAX_SHEETS_PER_SCAN = 80;
const SHEET_BATCH = 8;
const UNIT_PROPS = "Id,Description,ActiveState,SubState,Result,Type,WorkingDirectory,ExecStart,Triggers,NextElapseUSecRealtime,LastTriggerUSec,ExecMainStartTimestamp,ExecMainExitTimestamp,ExecMainStatus,TimersCalendar,EnvironmentFiles";

const GENERIC_SCRIPTS = new Set(["main", "index", "server", "run", "app", "cli", "cron", "start", "worker", "bot"]);
// Script path tail ("scripts/report_cron.py") linking a cron to the scanned files.
function scriptTail(script) {
  const parts = String(script || "").split("/").filter(Boolean);
  if (!parts.length) return null;
  if (parts.length === 1) return GENERIC_SCRIPTS.has(parts[0].replace(/\.\w+$/, "").toLowerCase()) || !/\.\w+$/.test(parts[0]) ? null : `/${parts[0]}`;
  return `/${parts.slice(-2).join("/")}`;
}

function declareUnits(declaredUnits, module, map, moduleNodeId) {
  for (const unit of module.controlUnits || []) declaredUnits.set(unit, { ...(declaredUnits.get(unit) || {}), module: moduleNodeId });
  for (const schedule of module.planning || []) {
    if (schedule.unit) declaredUnits.set(schedule.unit, { ...(declaredUnits.get(schedule.unit) || {}), module: declaredUnits.get(schedule.unit)?.module || moduleNodeId });
  }
  // "map.units" describes a unit without making it a unit this module controls.
  for (const [unit, config] of Object.entries(map?.units || {})) declaredUnits.set(unit, { ...(declaredUnits.get(unit) || {}), ...config, module: declaredUnits.get(unit)?.module || null });
}

// The promise's value, or null once `ms` have passed; the timer is cleared either way.
function resolveWithin(promise, ms) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export class AgentMapService {
  constructor({ store, projects, tmux, archives, handover, moduleService, workspaceRoot, noyauRoot = null, run, agentState = async () => null, subagents = null, now = () => Date.now(), scanStore = null, llm = null, systemd = Boolean(run) || platform.capabilities.systemd }) {
    this.systemd = systemd;
    this.scanStore = scanStore;
    this.llm = llm;
    this.scanJobs = new Map();
    this.store = store;
    this.projects = projects;
    this.tmux = tmux;
    this.archives = archives;
    this.handover = handover;
    this.moduleService = moduleService;
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.noyauDir = noyauRoot ? topDir(noyauRoot, this.workspaceRoot) : null;
    this.run = run;
    this.agentState = agentState;
    this.subagents = subagents;
    this.now = now;
    this.snapshots = new Map();
    this.exchangeCache = new Map();
    this.exchangeReads = new Map();
    this.transcripts = new TranscriptCache();
    this.prodStatus = new Map();
  }

  async transcriptFile(agent) {
    try {
      if (agent.assistant === "codex") return await this.handover.codexFile({ threadId: agent.threadId, cwd: agent.cwd, profileId: agent.profileId, codexAccountId: agent.codexAccountId });
      if (agent.assistant === "antigravity") return await this.handover.antigravityFile({ cwd: agent.cwd, profileId: agent.profileId });
      if (["claude", "claude-design"].includes(agent.assistant)) {
        if (agent.transcriptPath && await fs.stat(agent.transcriptPath).then(() => true, () => false)) return agent.transcriptPath;
        return agent.agentSessionId ? await this.handover.claudeFile({ agentSessionId: agent.agentSessionId, cwd: agent.cwd, claudeAccountId: agent.claudeAccountId, profileId: agent.profileId }) : null;
      }
    } catch { /* transcript absent */ }
    return null;
  }

  // Messages of the transcript's last 8 MB, then of what each later call finds appended to it.
  async transcriptEntries(file, assistant) {
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) return [];
    const cached = this.transcripts.get(file);
    if (cached && cached.ino === stat.ino && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.entries;
    const follows = cached && cached.ino === stat.ino && stat.size > cached.size && stat.size - cached.offset <= TRANSCRIPT_TAIL_BYTES;
    const start = follows ? cached.offset : Math.max(0, stat.size - TRANSCRIPT_TAIL_BYTES);
    const read = await readAppendedLines(file, start, stat.size).catch(() => null);
    if (!read) return [];
    // A tail that starts inside the file starts inside a line.
    const lines = !follows && start > 0 ? read.lines.slice(1) : read.lines;
    const added = lines.filter((line) => mayHoldMessage(line, assistant)).map((line) => parseTranscriptLine(line.toString("utf8"), assistant)).filter(Boolean);
    const entries = !follows ? added : added.length ? [...cached.entries, ...added] : cached.entries;
    this.transcripts.set(file, { ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs, offset: read.offset, entries });
    return entries;
  }

  async systemdUnits() {
    if (!this.systemd) return [];
    const show = async (scope, names) => {
      if (!names.length) return [];
      const args = [...(scope === "user" ? ["--user"] : []), "show", ...names, "--no-pager", "--timestamp=unix", `--property=${UNIT_PROPS}`];
      const { stdout } = await this.run("/usr/bin/systemctl", args, { timeout: 15_000 });
      return parseUnitShow(stdout).map((unit) => ({ ...unit, scope }));
    };
    const units = [];
    try {
      const { stdout } = await this.run("/usr/bin/systemctl", ["--user", "list-units", "--all", "--type=service,timer", "--plain", "--no-legend", "--no-pager"], { timeout: 15_000 });
      const names = stdout.split("\n").map((line) => line.trim().split(/\s+/)[0]).filter((name) => /^[\w@.\\-]+\.(service|timer)$/.test(name || ""));
      units.push(...await show("user", names));
    } catch { /* no systemd user instance */ }
    try {
      const files = await fs.readdir("/etc/systemd/system", { withFileTypes: true });
      const userIds = new Set(units.map((unit) => unit.Id));
      // A user unit wins over a system unit of the same name (an old, disabled system service).
      const names = files.filter((entry) => entry.isFile() && /\.(service|timer)$/.test(entry.name) && !entry.name.includes("@") && !userIds.has(entry.name)).map((entry) => entry.name);
      units.push(...await show("system", names));
    } catch { /* system units unreadable */ }
    return units;
  }

  async crontab() {
    try {
      const { stdout } = await this.run("/usr/bin/crontab", ["-l"], { timeout: 5000 });
      return parseCrontab(stdout);
    } catch {
      return [];
    }
  }

  async manifestMaps(projectId) {
    const project = this.projects.get(projectId);
    if (!project) return [];
    const modules = Object.values(this.moduleService.store.all()).filter((module) => module.projectId === projectId);
    const maps = [];
    for (const module of modules) {
      let raw = null;
      if (module.manifestPath) {
        try {
          const stat = await fs.stat(module.manifestPath);
          if (stat.size <= 64 * 1024) raw = JSON.parse(await fs.readFile(module.manifestPath, "utf8"))?.map || null;
        } catch { /* manifest moved */ }
      }
      maps.push({ module, map: normalizeMapConfig(raw) });
    }
    return maps;
  }

  // Output of a declared action (read-only by manifest contract), cached; never two runs at once.
  async actionOutput(module, actionId, ttl) {
    const key = `${module.id}:${actionId}`;
    const cached = this.prodStatus.get(key);
    const fresh = cached && this.now() - cached.at < ttl;
    if (fresh || cached?.pending) return cached?.value ?? null;
    const action = (module.actions || []).find((item) => item.id === actionId);
    if (!action?.command?.file) return null;
    const pending = this.run(action.command.file, action.command.args, { cwd: module.workingDirectory, timeout: Math.min(action.command.timeout || 30_000, 30_000) })
      .then(({ stdout }) => stdout, (error) => error.stdout || "")
      .then((value) => {
        this.prodStatus.set(key, { at: this.now(), value });
        return value;
      });
    this.prodStatus.set(key, { ...(cached || {}), pending: true });
    if (cached?.value != null) return cached.value;
    return resolveWithin(pending, ACTION_WAIT_MS);
  }

  async moduleStatus(module, actionId) {
    const output = await this.actionOutput(module, actionId, PROD_STATUS_TTL_MS);
    return output == null ? null : parseProdStatus(output);
  }

  relPath(file) {
    const relative = path.relative(this.workspaceRoot, file);
    if (!relative.startsWith("..")) return relative;
    const home = path.dirname(this.workspaceRoot);
    return file.startsWith(`${home}/`) ? `~/${path.relative(home, file)}` : file;
  }

  scanSummary(projectId) {
    const state = this.scanStore.project(projectId);
    const job = this.scanJobs.get(projectId);
    const diff = state.pending?.diff;
    return {
      running: Boolean(job && !job.done), phase: job && !job.done ? job.phase : null, progress: job && !job.done ? job.progress : null,
      lastRunAt: state.lastRunAt, appliedAt: state.applied?.scannedAt || null, error: state.lastError || null,
      pending: diff ? diff.added.length + diff.changed.length + diff.gone.length : 0,
    };
  }

  scanStatus(projectId) {
    const state = this.scanStore.project(projectId);
    const pending = state.pending;
    const find = (id) => pending?.inventory[id] || state.applied?.inventory?.[id] || { label: id };
    const items = (ids) => ids.map((id) => ({ id, label: find(id).label, type: find(id).type || null })).sort((a, b) => String(a.type).localeCompare(String(b.type)) || a.label.localeCompare(b.label, "fr"));
    return {
      ...this.scanSummary(projectId),
      result: pending ? {
        scannedAt: pending.scannedAt, dirs: pending.dirs, stats: pending.stats, total: Object.keys(pending.inventory).length,
        added: items(pending.diff.added), changed: items(pending.diff.changed), gone: items(pending.diff.gone),
      } : null,
      total: Object.keys((pending || state.applied)?.inventory || {}).length,
    };
  }

  // Starts a scan (one per project at a time). The diff is ready after the "scan" phase; sheets follow.
  startScan(projectId, context) {
    if (!this.scanStore) throw new Error("Scanner unavailable.");
    const current = this.scanJobs.get(projectId);
    if (current && !current.done) return current;
    const state = this.scanStore.project(projectId);
    const job = { phase: "scan", progress: "reading folders", done: false };
    job.promise = this.runScan(projectId, context, job)
      .then(() => { state.lastError = null; })
      .catch((error) => { state.lastError = error.message; })
      .finally(() => { job.done = true; this.invalidate(); return this.scanStore.save(); });
    this.scanJobs.set(projectId, job);
    return job;
  }

  async runScan(projectId, context, job) {
    const state = this.scanStore.project(projectId);
    const dirs = this.dirOwners().dirs(projectId).map((dir) => path.join(this.workspaceRoot, dir)).filter((dir) => !folderAccess.isHeld(dir));
    const live = await this.build({ ...context, projectId, span: WINDOWS["24h"], window: "24h", withScan: false });
    const unitIds = new Set(live.nodes.flatMap((node) => [node.meta.unit, node.meta.service]).filter(Boolean));
    const envFiles = (await this.systemdUnits()).filter((unit) => unitIds.has(unit.Id)).flatMap((unit) => unit.envFiles || []);
    job.progress = `${dirs.length} ${dirs.length < 2 ? "dossier" : "dossiers"}, ${envFiles.length} ${envFiles.length < 2 ? "fichier" : "fichiers"} d'environnement`;
    const { providers, stats } = await scanDirs(dirs, { extraEnvFiles: [...new Set(envFiles)], providers: await this.scanStore.providers() });

    const inventory = {};
    const byId = new Map(live.nodes.map((node) => [node.id, node]));
    for (const node of live.nodes) {
      if (node.type === "agent" || node.type === "founder") continue;
      const meta = node.meta;
      inventory[node.id] = { label: node.label, type: node.type, zone: node.zone, hash: hash(JSON.stringify([node.label, meta.schedule, meta.calendar, meta.script, meta.command, meta.what, meta.keys, meta.cost, meta.lifecycle])) };
    }
    // Unreadable remote crons (prod tunnel down): keep the last scan's ones instead of reporting them gone.
    const previous = state.applied?.inventory || {};
    for (const [id, item] of Object.entries(previous)) {
      const module = /^ext:([^:]+):/.exec(id)?.[1];
      if (item.type === "cron" && module && !item.gone && !inventory[id] && !live.nodes.some((node) => node.type === "cron" && node.id.startsWith(`ext:${module}:`))) inventory[id] = { ...item };
    }
    for (const provider of Object.values(providers)) {
      const id = `api:${provider.slug}`;
      inventory[id] = inventory[id] ? { ...inventory[id], hash: hash(inventory[id].hash + provider.hash) } : { label: provider.label, type: "api", zone: "external", hash: provider.hash };
    }

    // Sheets to write: everything without a hand-written description, keyed by its evidence (cached by hash).
    const queue = [];
    const rel = (file) => this.relPath(file);
    const want = (id, label, type, evidence) => {
      const key = hash(JSON.stringify([id, evidence]));
      inventory[id].sheet = key;
      if (!this.scanStore.state.sheets[key]) queue.push({ key, id, label, type, evidence });
      return key;
    };
    for (const provider of Object.values(providers)) {
      const id = `api:${provider.slug}`;
      if (byId.get(id)?.meta.whatSource === "carte") continue;
      provider.sheet = want(id, provider.label, "service externe / API", [
        provider.hosts.length ? `called hosts: ${provider.hosts.slice(0, 6).join(", ")}` : null,
        provider.keys.length ? `key names: ${provider.keys.slice(0, 10).map((key) => key.name).join(", ")}` : null,
        provider.sdks.length ? `paquets: ${provider.sdks.map((sdk) => sdk.name).join(", ")}` : null,
        `fichiers: ${provider.files.slice(0, 8).map(rel).join(", ")}${provider.fileCount > 8 ? ` (+${provider.fileCount - 8})` : ""}`,
      ].filter(Boolean));
    }
    for (const node of live.nodes) {
      if (!["service", "timer", "cron"].includes(node.type) || node.meta.whatSource === "carte") continue;
      const header = node.meta.scriptPath ? await this.scriptHeader(node.meta.scriptPath).catch(() => null) : null;
      want(node.id, node.label, node.type === "cron" ? "cron job" : node.type === "timer" ? "systemd timer" : "systemd service", [
        node.meta.description ? `description systemd: ${node.meta.description}` : null,
        node.meta.what && node.meta.whatSource !== "description systemd" ? `commentaire: ${node.meta.what}` : null,
        node.meta.scheduleText ? `horaire: ${node.meta.scheduleText}` : null,
        node.meta.command ? `commande: ${clip(redact(node.meta.command), 240)}` : null,
        header ? `script header: ${clip(redact(header), 600)}` : null,
      ].filter(Boolean));
    }

    const diff = diffInventories(state.applied?.inventory || {}, inventory);
    const pending = { scannedAt: new Date(this.now()).toISOString(), dirs: dirs.map(rel), stats, providers, inventory, diff };
    state.lastRunAt = pending.scannedAt;
    // Nothing new: the scan replaces the applied state directly (fresh hashes), no badge.
    if (state.applied && !diff.added.length && !diff.changed.length && !diff.gone.length) {
      state.applied = this.mergeApplied(state.applied, pending);
      state.pending = null;
    } else state.pending = pending;
    await this.scanStore.save();
    this.invalidate();

    if (!this.llm || !queue.length) return;
    job.phase = "fiches";
    const batch = queue.slice(0, MAX_SHEETS_PER_SCAN);
    let done = 0;
    for (let index = 0; index < batch.length; index += SHEET_BATCH) {
      job.progress = `${done}/${batch.length} cards written`;
      const chunk = batch.slice(index, index + SHEET_BATCH);
      try {
        const answer = await this.llm(sheetPrompt(chunk));
        for (const item of Array.isArray(answer?.items) ? answer.items : []) {
          const target = chunk.find((entry) => entry.id === item?.id);
          const what = clip(cleanText(item?.what), 600);
          if (!target || !what) continue;
          this.scanStore.state.sheets[target.key] = { what, usedIn: (Array.isArray(item.usedIn) ? item.usedIn : []).map((value) => clip(cleanText(value), 120)).filter(Boolean).slice(0, 5), at: new Date(this.now()).toISOString() };
          done += 1;
        }
      } catch (error) {
        job.progress = `fiches: ${clip(error.message, 120)}`;
      }
      await this.scanStore.save();
      this.invalidate();
    }
  }

  mergeApplied(previous, pending) {
    const inventory = { ...pending.inventory };
    const providers = { ...pending.providers };
    for (const [id, item] of Object.entries(previous?.inventory || {})) if (!inventory[id]) inventory[id] = { ...item, gone: true };
    for (const [slug, provider] of Object.entries(previous?.providers || {})) if (!providers[slug]) providers[slug] = { ...provider, gone: true };
    return { scannedAt: pending.scannedAt, dirs: pending.dirs, stats: pending.stats, providers, inventory };
  }

  async applyScan(projectId) {
    const state = this.scanStore.project(projectId);
    if (!state.pending) throw Object.assign(new Error("No scan to apply."), { statusCode: 409 });
    state.applied = this.mergeApplied(state.applied, state.pending);
    state.pending = null;
    await this.scanStore.save();
    this.invalidate();
    return this.scanStatus(projectId);
  }

  async setOverride(projectId, nodeId, fields) {
    const fix = {};
    if (typeof fields.what === "string") fix.what = clip(cleanText(fields.what), 800);
    if (fields.cost !== undefined) fix.cost = COSTS[fields.cost] ? fields.cost : null;
    if (typeof fields.costNote === "string") fix.costNote = clip(cleanText(fields.costNote), 200);
    if (fields.lifecycle !== undefined) fix.lifecycle = [...LIFECYCLES, "no longer detected", "plus détecté"].includes(fields.lifecycle) ? fields.lifecycle : null;
    const all = (this.scanStore.overrides[projectId] ||= {});
    const next = { ...(all[nodeId] || {}), ...fix, updatedAt: new Date(this.now()).toISOString() };
    for (const key of Object.keys(next)) if (next[key] === null || next[key] === "") delete next[key];
    if (Object.keys(next).length <= 1) delete all[nodeId];
    else all[nodeId] = next;
    await this.scanStore.save();
    this.invalidate();
    return all[nodeId] || null;
  }

  // Workspace folder -> owning project (votes: agents by cwd, modules by root).
  dirOwners() {
    const dirVotes = new Map();
    const vote = (dir, id, weight) => {
      if (!dir) return;
      const votes = dirVotes.get(dir) || new Map();
      votes.set(id, (votes.get(id) || 0) + weight);
      dirVotes.set(dir, votes);
    };
    for (const metadata of Object.values(this.store.all())) if (metadata.projectId) vote(topDir(metadata.cwd, this.workspaceRoot), metadata.projectId, 1);
    // Noyau hosts other projects' manifests: its own folder does not vote for them.
    for (const module of Object.values(this.moduleService.store.all())) {
      const dir = topDir(module.projectRoot, this.workspaceRoot);
      if (dir && dir !== this.noyauDir) vote(dir, module.projectId, 10);
    }
    const owner = (dir) => {
      const votes = dirVotes.get(dir);
      return votes ? [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
    };
    owner.dirs = (projectId) => [...dirVotes.keys()].filter((dir) => owner(dir) === projectId);
    return owner;
  }

  invalidate() {
    this.snapshots.clear();
    this.exchangeCache.clear();
  }

  async snapshot({ projectId, window = "24h", visibleProjects, sessionVisible, viewer }) {
    const span = WINDOWS[window] || WINDOWS["24h"];
    const key = `${viewer}:${projectId}:${window}:${Object.keys(visibleProjects).sort().join(",")}`;
    const cached = this.snapshots.get(key);
    if (cached && this.now() - cached.at < SNAPSHOT_TTL_MS) return cached.value;
    const value = await this.build({ projectId, span, window, visibleProjects, sessionVisible });
    setBounded(this.snapshots, key, { at: this.now(), value }, CACHE_KEYS_LIMIT);
    return value;
  }

  // Light (no services or journals): the live view rereads it every few seconds.
  // projectId null = every visible project, agents without a project included.
  async exchanges({ projectId = null, window = "24h", visibleProjects, sessionVisible, agentId = null, viewer }) {
    const key = `${viewer}:${projectId}:${window}:${Object.keys(visibleProjects).sort().join(",")}`;
    const cached = this.exchangeCache.get(key);
    let list = cached && this.now() - cached.at < EXCHANGE_TTL_MS ? cached.value : null;
    if (!list) {
      // Clients asking at the same time share one computation.
      let pending = this.exchangeReads.get(key);
      if (!pending) {
        pending = this.readExchanges({ projectId, window, visibleProjects, sessionVisible })
          .then((value) => { setBounded(this.exchangeCache, key, { at: this.now(), value }, CACHE_KEYS_LIMIT); return value; })
          .finally(() => this.exchangeReads.delete(key));
        this.exchangeReads.set(key, pending);
      }
      list = await pending;
    }
    return agentId ? list.filter((item) => item.fromId === agentId || item.toId === agentId) : list;
  }

  async readExchanges({ projectId, window, visibleProjects, sessionVisible }) {
    const since = this.now() - (WINDOWS[window] || WINDOWS["24h"]);
    const inScope = (id) => (projectId ? id === projectId : !id || Boolean(visibleProjects[id]));
    const agents = Object.entries(this.store.all())
      .filter(([id, metadata]) => inScope(metadata.projectId) && sessionVisible(id) && metadata.assistant !== "shell")
      .map(([id, metadata]) => ({ id, ...metadata }));
    for (const entry of await this.archives.list().catch(() => [])) {
      if (!inScope(entry.projectId) || (!entry.projectId && !projectId) || agents.some((agent) => agent.id === entry.id)) continue;
      if (this.now() - Date.parse(entry.archivedAt || 0) <= ARCHIVE_RECENT_MS) agents.push({ ...entry, archived: true });
    }
    const idByName = new Map();
    for (const [id, metadata] of Object.entries(this.store.all())) if (metadata.name && sessionVisible(id)) idByName.set(metadata.name, id);
    const list = [];
    for (const agent of agents) {
      const file = await this.transcriptFile(agent);
      // Last written before the window: nothing in it can be recent enough.
      const writtenAt = file ? await fs.stat(file).then((stat) => stat.mtimeMs, () => 0) : 0;
      if (writtenAt < since) continue;
      const events = conversationEvents(await this.transcriptEntries(file, agent.assistant), { creator: creatorOf(agent.description), since });
      events.forEach((event, index) => {
        if (event.direction !== "in" || event.kind !== "agent" || !event.at) return;
        const next = events[index + 1];
        list.push({
          id: `${event.at}:${agent.id}`, at: new Date(event.at).toISOString(),
          from: event.from, fromId: idByName.get(event.from) || null,
          to: agent.name || agent.id, toId: agent.id, toArchived: Boolean(agent.archived), projectId: agent.projectId || null,
          text: clip(redact(event.text), EXCHANGE_TEXT_CHARS),
          reply: next?.direction === "out" ? clip(redact(next.text), EXCHANGE_TEXT_CHARS) : null,
        });
      });
    }
    for (const agent of agents) {
      for (const item of agent.transcriptPath && this.subagents ? await this.subagents(agent) : []) {
        const at = item.startedAt || item.updatedAt;
        if (Date.parse(item.updatedAt) < since) continue;
        list.push({
          id: `sub:${item.id}`, at, kind: "subagent", running: item.running,
          from: agent.name || agent.id, fromId: agent.id,
          to: item.description || item.type || item.id, toId: null, toArchived: true, projectId: agent.projectId || null,
          text: clip(redact(item.prompt), EXCHANGE_TEXT_CHARS),
          reply: item.running ? null : clip(redact(item.lastText), EXCHANGE_TEXT_CHARS) || null,
        });
      }
    }
    list.sort((a, b) => a.at.localeCompare(b.at));
    return list.slice(-EXCHANGE_LIMIT);
  }

  async build({ projectId, span, window, visibleProjects, sessionVisible, withScan = true }) {
    const project = visibleProjects[projectId];
    if (!project) throw new Error("Project not found.");
    const now = this.now();
    const graph = new MapGraph();
    const context = { projectId, now, since: now - span, visibleProjects, sessionVisible, graph, dirOwner: this.dirOwners() };
    graph.addNode({ id: "founder", type: "founder", label: "Fondateur", zone: "agents", status: "ok" });

    const liveSessions = new Map((await this.tmux.list().catch(() => [])).map((session) => [session.id, session]));
    const agents = await this.projectAgents(context, liveSessions);
    const resolveAgent = await this.addAgentNodes(context, agents);
    const chats = await this.addAgentMessages(context, agents, resolveAgent);

    const maps = await this.manifestMaps(projectId);
    const { declaredUnits, localIds } = await this.addModuleNodes(context, maps);
    await this.addUnitNodes(context, maps, declaredUnits);
    await this.addCrontabNodes(context);
    addDeclaredApis(graph, maps);
    addDeclaredLinks(graph, maps, localIds, resolveAgent);

    const scanState = withScan && this.scanStore ? this.scanStore.project(projectId) : null;
    if (scanState?.applied) this.addScanResults(context, scanState.applied);

    weighActivity(graph, now);
    applyOverrides(graph, this.scanStore?.overrides[projectId]);
    markPaid(graph);
    const links = [...graph.links.values()].filter((link) => graph.nodes.has(link.source) && graph.nodes.has(link.target));
    const chatEvents = summarizeChats(graph, chats);
    const nodes = [...graph.nodes.values()];
    return {
      generatedAt: new Date(now).toISOString(),
      scan: scanState ? this.scanSummary(projectId) : null,
      project: { id: projectId, name: project.name },
      window,
      zones: ZONES,
      nodes,
      links,
      kpis: mapKpis(nodes, links, liveSessions, now),
      chats: chatEvents,
    };
  }

  // Registered agents of the project (running and paused), then recently archived ones.
  async projectAgents({ projectId, now, visibleProjects, sessionVisible }, liveSessions) {
    const agents = [];
    for (const [id, metadata] of Object.entries(this.store.all())) {
      if (metadata.projectId !== projectId || !sessionVisible(id) || metadata.assistant === "shell") continue;
      agents.push({ id, ...metadata, running: liveSessions.has(id), session: liveSessions.get(id) || null, archived: false });
    }
    for (const entry of await this.archives.list().catch(() => [])) {
      if (entry.projectId !== projectId || !visibleProjects[entry.projectId] || agents.some((agent) => agent.id === entry.id)) continue;
      if (now - Date.parse(entry.archivedAt || 0) > ARCHIVE_RECENT_MS) continue;
      agents.push({ ...entry, running: false, archived: true });
    }
    return agents;
  }

  // Adds one node per agent; returns a resolver from an agent name to its node (foreign or ghost nodes on demand).
  async addAgentNodes({ projectId, visibleProjects, graph }, agents) {
    const byName = new Map();
    for (const agent of agents) {
      const state = agent.running ? await this.agentState(agent.session, agent) : null;
      graph.addNode(agentNode(agent, state, topDir(agent.cwd, this.workspaceRoot)));
      if (!byName.has(agent.name) || !agent.archived) byName.set(agent.name, `agent:${agent.id}`);
    }
    return (name) => {
      if (!name) return null;
      if (byName.has(name)) return byName.get(name);
      for (const [id, metadata] of Object.entries(this.store.all())) {
        if (metadata.name !== name || !visibleProjects[metadata.projectId]) continue;
        const foreign = metadata.projectId !== projectId ? visibleProjects[metadata.projectId]?.name : null;
        graph.addNode({ id: `agent:${id}`, type: "agent", label: name, zone: "agents", status: "ok", foreign, sessionId: id, meta: { assistant: metadata.assistant || null, foreign, canMessage: false } });
        byName.set(name, `agent:${id}`);
        return `agent:${id}`;
      }
      const ghost = `agent:~${slug(name)}`;
      graph.addNode({ id: ghost, type: "agent", label: name, zone: "agents", status: "stop", archived: true, meta: { state: "archived", canMessage: false } });
      byName.set(name, ghost);
      return ghost;
    };
  }

  // Messages read from the agents' transcripts within the time window: links, activity and per-agent chats.
  async addAgentMessages({ since, graph }, agents, resolveAgent) {
    const chats = new Map();
    for (const agent of agents) {
      const nodeId = `agent:${agent.id}`;
      const node = graph.nodes.get(nodeId);
      const creator = creatorOf(agent.description);
      if (creator) graph.addLink(resolveAgent(creator.name), nodeId, "created", { at: Date.parse(agent.createdAt || "") || null });
      const file = await this.transcriptFile(agent);
      if (!file) continue;
      const events = conversationEvents(await this.transcriptEntries(file, agent.assistant), { creator, since, working: node.status === "run" });
      const list = chats.get(nodeId) || [];
      for (const event of events) {
        list.push(event);
        if (event.direction !== "in") {
          node.activity += 0.5;
          continue;
        }
        node.activity += 1;
        if (event.kind === "incident" || event.kind === "notice") continue;
        const source = event.kind === "founder" ? "founder" : resolveAgent(event.from);
        graph.addLink(source, nodeId, event.kind === "founder" ? "founder" : "message", { at: event.at });
        if (graph.nodes.has(source)) graph.nodes.get(source).activity += 1;
        if (source === "founder" || source === nodeId) continue;
        const sent = chats.get(source) || [];
        sent.push({ ...event, direction: "out", kind: "sent", to: node.label });
        chats.set(source, sent);
      }
      chats.set(nodeId, list);
    }
    return chats;
  }

  // Modules and their "map" declarations: declared nodes, status action and remote crons.
  async addModuleNodes(context, maps) {
    const { graph } = context;
    const declaredUnits = new Map();
    const localIds = new Map();
    for (const { module, map } of maps) {
      if (module.removed) continue;
      const moduleNode = graph.addNode(moduleNodeOf(module, map));
      declareUnits(declaredUnits, module, map, moduleNode.id);
      if (!map) continue;
      const status = map.statusAction ? await this.moduleStatus(module, map.statusAction).catch(() => null) : null;
      if (status) {
        moduleNode.meta.reachable = status.reachable;
        if (status.maintenance) moduleNode.meta.maintenance = status.maintenance;
        if (!status.reachable) moduleNode.status = "unknown";
      } else if (map.statusAction) moduleNode.status = "unknown";
      for (const node of map.nodes) {
        const id = node.type === "api" ? `api:${node.id}` : `ext:${module.moduleId}:${node.id}`;
        localIds.set(`${module.moduleId}:${node.id}`, id);
        const keyed = node.statusKey && status?.reachable ? status.keys[node.statusKey] : null;
        graph.addNode(declaredNode(id, node, module, map, keyed));
        if (node.type !== "api") graph.addLink(moduleNode.id, id, "declares");
      }
      if (map.crons) await this.addRemoteCrons(context, module, map, status, moduleNode, localIds);
    }
    return { declaredUnits, localIds };
  }

  // Remote crons read by a "crons" action (commented crontab, sensitive values masked server-side).
  async addRemoteCrons({ now, graph }, module, map, status, moduleNode, localIds) {
    const listing = await this.actionOutput(module, map.crons.action, CRON_LIST_TTL_MS).catch(() => null);
    const cronState = map.crons.statusKey && status?.reachable ? status.keys[map.crons.statusKey] || "unknown" : "unknown";
    for (const entry of parseCronListing(listing || "")) {
      const id = `ext:${module.moduleId}:${entry.id}`;
      localIds.set(`${module.moduleId}:${entry.id}`, id);
      graph.addNode(remoteCronNode(id, entry, module, map, cronState, now));
      graph.addLink(moduleNode.id, id, "declares");
    }
  }

  // systemd units owned by the project (by folder) or declared by a manifest or a map.
  async addUnitNodes({ projectId, now, graph, dirOwner, units: knownUnits = null }, maps, declaredUnits) {
    const referencedUnits = new Set();
    for (const { map } of maps) {
      for (const link of map?.links || []) {
        for (const ref of [link.source, link.target]) if (ref.startsWith("unit:")) referencedUnits.add(ref.slice(5));
      }
    }
    const units = knownUnits || await this.systemdUnits();
    const unitsById = new Map(units.map((unit) => [unit.Id, unit]));
    for (const unit of units) {
      for (const triggered of triggersOf(unit)) if (unitsById.has(triggered)) unitsById.get(triggered).triggeredBy = unit.Id;
    }
    const unitDir = (unit) => topDir(unit.WorkingDirectory, this.workspaceRoot) || execArgv(unit.ExecStart).map((token) => topDir(token, this.workspaceRoot)).find(Boolean) || null;
    const included = new Set();
    for (const unit of units) {
      if (dirOwner(unitDir(unit)) === projectId || declaredUnits.has(unit.Id) || referencedUnits.has(unit.Id)) included.add(unit.Id);
    }
    for (const id of [...included]) {
      const unit = unitsById.get(id);
      for (const triggered of triggersOf(unit)) if (unitsById.has(triggered)) included.add(triggered);
      if (unit?.triggeredBy) included.add(unit.triggeredBy);
    }
    for (const id of included) {
      const targets = id.endsWith(".timer") ? triggersOf(unitsById.get(id)) : [];
      if (targets.length === 1 && included.has(targets[0]) && unitsById.get(targets[0])?.triggeredBy === id) graph.unitAlias.set(`unit:${targets[0]}`, `unit:${id}`);
    }
    for (const id of included) {
      const unit = unitsById.get(id);
      if (!unit || graph.unitAlias.has(`unit:${id}`)) continue;
      const isTimer = id.endsWith(".timer");
      const triggered = isTimer ? unitsById.get(String(unit.Triggers || "").split(/\s+/)[0]) : null;
      const declared = { ...(triggered ? declaredUnits.get(triggered.Id) : {}), ...(declaredUnits.get(id) || {}) };
      const isShared = dirOwner(unitDir(triggered || unit)) !== projectId && !declared.module;
      const ownerModule = declared.module ? graph.nodes.get(declared.module)?.label : null;
      graph.addNode(this.unitNode({ id, unit, triggered, declared, isShared, ownerModule, now }));
      if (isTimer) {
        for (const target of triggersOf(unit)) if (included.has(target)) graph.addLink(`unit:${id}`, `unit:${target}`, "triggers");
      }
      if (declared.module && (isTimer || !unit.triggeredBy)) graph.addLink(declared.module, `unit:${id}`, "controls");
    }
  }

  unitNode({ id, unit, triggered, declared, isShared, ownerModule, now }) {
    const isTimer = id.endsWith(".timer");
    const name = id.replace(/\.(service|timer)$/, "");
    const source = triggered || unit;
    const startedAt = systemdTime(source.ExecMainStartTimestamp);
    const exitedAt = systemdTime(source.ExecMainExitTimestamp);
    const argv = execArgv(source.ExecStart);
    const scriptToken = argv.slice(0, 8).find((token) => SCRIPT_FILE.test(token) && !token.includes("="));
    const scriptPath = scriptToken ? path.resolve(source.WorkingDirectory && !path.isAbsolute(scriptToken) ? source.WorkingDirectory : "/", scriptToken) : null;
    let scheduleText = null;
    if (isTimer) scheduleText = describeCalendar(unit.calendars, { now: new Date(now) });
    else if (!unit.triggeredBy && unit.ActiveState === "active") scheduleText = "service permanent";
    return {
      id: `unit:${id}`, type: isTimer ? "timer" : "service", role: declared.role || null, label: declared.label || name,
      zone: declared.zone || (isShared ? "infra" : DIFFUSION_UNIT.test(name) ? "diffusion" : "infra"),
      status: unitStatus(unit, triggered), shared: isShared,
      meta: {
        unit: id, service: triggered?.Id || null, scope: unit.scope, description: clip(unit.Description, 160), active: unit.ActiveState, sub: unit.SubState,
        what: declared.desc || clip(source.Description || unit.Description, 200) || null, whatSource: declared.desc ? "carte" : "description systemd", verify: declared.verify || false,
        produces: declared.produces || [], dependsOn: declared.dependsOn || [], owner: declared.owner || ownerModule || null,
        usedIn: declared.usedIn || [], keys: declared.keys || [], cost: declared.cost || null, costNote: declared.costNote || null, quota: declared.quota || null,
        lifecycle: declared.lifecycle || (unit.ActiveState === "active" || unit.triggeredBy ? "active" : "stopped"),
        manage: declared.manage || (ownerModule ? `Noyau · module ${ownerModule}` : "systemctl --user"),
        result: source.Result || null, exitStatus: source.ExecMainStatus ?? null,
        lastRun: startedAt || systemdTime(unit.LastTriggerUSec), lastExit: exitedAt,
        durationMs: startedAt && exitedAt && Date.parse(exitedAt) >= Date.parse(startedAt) ? Date.parse(exitedAt) - Date.parse(startedAt) : null,
        nextRun: isTimer ? systemdTime(unit.NextElapseUSecRealtime) : null,
        calendar: isTimer ? clip(unit.calendars.join(" · "), 120) || null : null,
        scheduleText,
        script: scriptName(argv), scriptPath: scriptPath && topDir(scriptPath, this.workspaceRoot) ? scriptPath : null,
        command: clip(redact(argv.join(" ")), 400) || null, workingDirectory: source.WorkingDirectory || null,
      },
    };
  }

  // Local crontab: schedule and script name only.
  async addCrontabNodes({ projectId, now, graph, dirOwner, cronJobs = null }) {
    const home = path.dirname(this.workspaceRoot);
    for (const job of cronJobs || await this.crontab()) {
      const own = job.paths.map((token) => topDir(token.replace(/^~/, home), this.workspaceRoot)).find(Boolean);
      if (dirOwner(own) !== projectId) continue;
      graph.addNode({
        id: `cron:${job.id}`, type: "cron", label: job.script || "cron job", zone: "infra", status: "unknown",
        meta: { schedule: job.schedule, scheduleText: describeCron(job.schedule, { timezone: "" }), nextRun: nextCronRun(job.schedule, { from: new Date(now), utc: false }), host: "Ce PC", script: job.script, what: null },
      });
    }
  }

  // Timers and cron jobs of every visible project, without the rest of the map. The machine is read once for all projects.
  async automations({ visibleProjects }) {
    const now = this.now();
    const dirOwner = this.dirOwners();
    const [units, cronJobs] = await Promise.all([this.systemdUnits(), this.crontab()]);
    const perProject = await Promise.all(Object.keys(visibleProjects).map(async (projectId) => {
      const graph = new MapGraph();
      const context = { projectId, now, graph, dirOwner, units, cronJobs };
      const maps = (await this.manifestMaps(projectId)).filter(({ module }) => !module.removed);
      const declaredUnits = new Map();
      await Promise.all(maps.map(async ({ module, map }) => {
        const moduleNode = graph.addNode(moduleNodeOf(module, map));
        declareUnits(declaredUnits, module, map, moduleNode.id);
        if (map?.crons) await resolveWithin(this.addRemoteCrons(context, module, map, null, moduleNode, new Map()), ACTION_WAIT_MS);
      }));
      await this.addUnitNodes(context, maps, declaredUnits);
      await this.addCrontabNodes(context);
      applyOverrides(graph, this.scanStore?.overrides[projectId]);
      return [...graph.nodes.values()].filter((node) => ["timer", "cron"].includes(node.type) && !node.shared).map((node) => ({
        id: node.id, projectId, kind: node.type, name: node.label, what: node.meta.what || null, scheduleText: node.meta.scheduleText || null,
        nextRun: node.meta.nextRun || null, lastRun: node.meta.lastRun || null, status: node.status, host: node.meta.host || null,
      }));
    }));
    return perProject.flat().sort((a, b) => a.name.localeCompare(b.name));
  }

  // Applied scan (Explore button): detected providers, generated sheets, nodes no longer detected shown greyed out.
  addScanResults({ projectId, graph, dirOwner }, applied) {
    const sheets = this.scanStore.state.sheets;
    const rel = (file) => this.relPath(file);
    const roots = new Set([this.workspaceRoot, ...dirOwner.dirs(projectId).map((dir) => path.join(this.workspaceRoot, dir))]);
    const scopes = [];
    const rootServices = [];
    for (const node of graph.nodes.values()) {
      if (!["service", "timer", "cron"].includes(node.type)) continue;
      const scope = node.meta.scriptPath ? path.dirname(node.meta.scriptPath) : node.meta.workingDirectory;
      scopes.push({ id: node.id, scope: scope && !roots.has(scope) ? scope : null, tail: scriptTail(node.meta.script) });
      // Code at the project root (a web app): attached to the permanent service started from that root.
      if (node.type === "service" && !node.meta.service && node.meta.scheduleText === "service permanent" && roots.has(node.meta.workingDirectory)) {
        rootServices.push({ id: node.id, root: node.meta.workingDirectory });
      }
    }
    for (const provider of Object.values(applied.providers || {})) {
      const id = `api:${provider.slug}`;
      addProviderNode(graph, provider, sheets[provider.sheet] || null, applied.scannedAt, rel);
      if (provider.gone) continue;
      let isLinked = false;
      for (const file of provider.files) {
        for (const scope of scopes) {
          if ((scope.scope && file.startsWith(`${scope.scope}/`)) || (scope.tail && file.endsWith(scope.tail))) {
            graph.addLink(scope.id, id, "calls", { label: "detected" });
            isLinked = true;
          }
        }
      }
      if (isLinked) continue;
      for (const service of rootServices) {
        if (provider.files.some((file) => file.startsWith(`${service.root}/`))) graph.addLink(service.id, id, "calls", { label: "detected" });
      }
    }
    for (const [rawId, item] of Object.entries(applied.inventory || {})) {
      const node = graph.nodes.get(graph.unitAlias.get(rawId) || rawId);
      const sheet = item.sheet ? sheets[item.sheet] : null;
      if (node && sheet?.what && node.type !== "api" && node.meta.whatSource !== "carte") {
        if (node.meta.what && node.meta.what !== sheet.what) node.meta.note ||= node.meta.what;
        Object.assign(node.meta, { what: sheet.what, whatSource: SCAN_SHEET_SOURCE });
      }
      if (!node && item.gone && item.type !== "api") {
        graph.addNode({ id: rawId, type: item.type, label: item.label, zone: item.zone || "infra", status: "stop", gone: true, meta: { what: "No longer detected on the last scan: kept grayed out, nothing was deleted.", whatSource: "scan", lifecycle: "no longer detected" } });
      }
    }
  }

  // On-demand details: journal (last lines and errors), unit and script header comments, masked.
  async journal(unitId, scope, span, { errorsOnly = false, lines = 6 } = {}) {
    if (!this.systemd || !/^[\w@.-]+\.(service|timer)$/.test(unitId || "")) return [];
    const target = unitId.endsWith(".timer") ? unitId.replace(/\.timer$/, ".service") : unitId;
    const args = [...(scope === "user" ? ["--user"] : []), "-u", target, ...(errorsOnly ? ["-p", "warning"] : []), "-n", String(lines + 4), "--since", span === "7d" ? "-7d" : "-24h", "-o", "short-iso", "--no-pager", "-q"];
    try {
      const { stdout } = await this.run("/usr/bin/journalctl", args, { timeout: 8000 });
      return stdout.split("\n").map((line) => line.trim()).filter(Boolean)
        .map((line) => {
          const match = line.match(/^(\S+)\s+\S+\s+[^:]+:\s*(.*)$/);
          return { at: match ? match[1] : null, text: clip(redact(match ? match[2] : line), 240) };
        })
        .filter((entry) => entry.text && !/^(Started|Starting|Finished|Stopped|Stopping|Consumed) /.test(entry.text) && !/: Consumed .* CPU time/.test(entry.text) && !/: Deactivated successfully\.$/.test(entry.text))
        .slice(-lines);
    } catch {
      return [];
    }
  }

  async unitErrors(unitId, scope, span = "24h") {
    return this.journal(unitId, scope, span, { errorsOnly: true, lines: 5 });
  }

  async unitComments(units, scope) {
    if (!this.systemd) return [];
    const comments = [];
    for (const unit of units.filter((item) => /^[\w@.-]+\.(service|timer)$/.test(item || ""))) {
      try {
        const { stdout } = await this.run("/usr/bin/systemctl", [...(scope === "user" ? ["--user"] : []), "cat", unit, "--no-pager"], { timeout: 5000 });
        for (const line of stdout.split("\n")) {
          const body = line.match(/^\s*[#;]\s?(.*)$/)?.[1]?.trim();
          if (!body || body.startsWith("/") || /(daemon-reload|enable --now|cp to ~|^User unit)/i.test(body)) continue;
          comments.push(clip(redact(body), 220));
        }
      } catch { /* unit missing */ }
    }
    return [...new Set(comments)].slice(0, 8);
  }

  async scriptHeader(file) {
    if (!file || !topDir(file, this.workspaceRoot) || !SCRIPT_FILE.test(file) || /(^|\/)\.env|config/i.test(path.basename(file))) return [];
    try {
      const head = (await readHead(file, 6000)).split("\n").slice(0, 60);
      const lines = [];
      let started = false;
      for (const line of head) {
        const trimmed = line.trim();
        if (!started && (!trimmed || trimmed.startsWith("#!") || trimmed === "<?php" || /^['"]use strict/.test(trimmed))) continue;
        const body = trimmed.match(/^(?:\/\/+|#+|\/\*+|\*+\/?|""")\s?(.*)$/)?.[1];
        if (body === undefined) break;
        started = true;
        const text = body.replace(/\*\/$/, "").replace(/"""$/, "").trim();
        if (text && !/^(@|eslint|-\*-)/.test(text)) lines.push(clip(redact(text), 220));
        if (lines.length >= 8) break;
      }
      return lines;
    } catch {
      return [];
    }
  }

  async nodeDetails(node, span) {
    const meta = node.meta || {};
    if (!meta.unit) return { logs: [], errors: [], comments: [], header: [] };
    const units = [meta.unit, meta.service].filter(Boolean);
    const [logs, errors, comments, header] = await Promise.all([
      this.journal(meta.unit, meta.scope, span, { lines: 5 }),
      this.unitErrors(meta.unit, meta.scope, span),
      this.unitComments(units, meta.scope),
      this.scriptHeader(meta.scriptPath),
    ]);
    return { logs, errors, comments, header };
  }
}
