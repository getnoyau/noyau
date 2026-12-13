// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chatConfig, readModuleChat } from "./module-chat.js";
import { canonicalPath } from "./real-path.js";
import { boardConfig, boardMedia, readModuleBoard } from "./module-board.js";
import { trackerConfig } from "./module-tracker.js";
import { delayMinutes, parseCalendarIterations, parseEnvironment, parseJournalRuns, parseTimerShow, planningConfig, queueOccurrences, queuePast, readPlanningState, slotFor, readBoosts, writeBoost, nearTime, parisDate, parisKey } from "./module-planning.js";
import { swallow } from "./observability.js";
import { DeviceBuilds, deviceBuildConfig } from "./module-builds.js";
import { isInside } from "./platform/path-inside.js";
import { projectCommand, projectExecFile, projectExecIsolated } from "./project-exec.js";

const execFileAsync = promisify(execFile);
const MODULE_PATTERN = /^[a-z0-9][a-z0-9-]{0,60}$/;
const UNIT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9@_.:-]*\.(?:service|timer)$/;
// Noyau's own units (noyau.service, noyau-agents…) are never a module's to stop, disable or override.
const RESERVED_UNIT = /^noyau/i;
// Host variables a module action keeps; the rest of the server's environment (tokens, keys) stays out.
const ACTION_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TERM", "TZ", "TMPDIR", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "NODE_ENV", "SSH_AUTH_SOCK", "JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "NVM_DIR", "NVM_BIN"];
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,200}$/;
const EXECUTABLE_ROOTS = ["/bin/", "/usr/bin/", "/usr/local/bin/"];

function cleanText(value, fallback, limit = 120) {
  return String(value || fallback).trim().slice(0, limit);
}

function validateUnits(units) {
  const normalized = [...new Set(Array.isArray(units) ? units : [])];
  if (normalized.length > 20 || normalized.some((unit) => !UNIT_PATTERN.test(unit) || RESERVED_UNIT.test(unit))) throw publicError("invalid-module-systemd-units", "Invalid module systemd units.");
  return normalized;
}

function sameDirectory(left, right) {
  return Boolean(left) && Boolean(right) && canonicalPath(path.resolve(left)) === canonicalPath(path.resolve(right));
}

function externalLinks(links) {
  return (Array.isArray(links) ? links : []).slice(0, 12).map((link) => {
    let url;
    try { url = new URL(String(link.url || "")); } catch { throw publicError("invalid-module-link", "Invalid module link."); }
    if (!MODULE_PATTERN.test(link.id) || url.protocol !== "https:" || url.href.length > 2048) throw publicError("invalid-module-link", "Invalid module link.");
    return {
      id: link.id,
      label: cleanText(link.label, link.id, 50),
      description: cleanText(link.description, "", 140),
      url: url.href,
      tone: ["primary", "neutral"].includes(link.tone) ? link.tone : "neutral",
    };
  });
}

function actionArgs(args) {
  if (!Array.isArray(args) || args.length > 30 || args.some((arg) => typeof arg !== "string" || arg.length > 300)) throw publicError("invalid-module-action", "Invalid module action.");
  return [...args];
}

function actionInput(value, args) {
  const min = Math.max(1, Math.floor(Number(value.min) || 1));
  const max = Math.min(100_000, Math.floor(Number(value.max) || 1000));
  const fallback = Math.floor(Number(value.default) || min);
  if (min > max || fallback < min || fallback > max || !args.some((arg) => arg.includes("{input}"))) throw publicError("invalid-action-parameter", "Invalid action parameter.");
  return { label: cleanText(value.label, "Nombre", 30), min, max, default: fallback };
}

function knowledgeSource(value) {
  if (!value) return null;
  if (value.provider === "google-drive-public" && DRIVE_ID_PATTERN.test(String(value.rootId || ""))) {
    return { provider: value.provider, rootId: value.rootId, label: cleanText(value.label, "Contenu Drive", 50), agentCommand: cleanText(value.agentCommand, "noyau-knowledge", 80) };
  }
  if (value.provider === "notion") return { provider: value.provider, rootId: null, label: cleanText(value.label, "Contenu Notion", 50), agentCommand: cleanText(value.agentCommand, "noyau-knowledge", 80) };
  throw publicError("invalid-module-knowledge-source", "Invalid module knowledge source.");
}

function parseSystemdShow(output) {
  const states = [];
  let current = {};
  const flush = () => {
    if (current.Id) states.push(current);
    current = {};
  };
  for (const line of String(output).split("\n")) {
    if (!line) {
      flush();
      continue;
    }
    const separator = line.indexOf("=");
    if (separator > 0) current[line.slice(0, separator)] = line.slice(separator + 1);
  }
  flush();
  return states;
}

function timerTime(value, fallback) {
  const match = String(value || "").match(/\b(\d{2}:\d{2}):\d{2}\b/);
  return match?.[1] || fallback;
}

async function defaultRun(file, args, options = {}) {
  // Module units and adb belong to the Noyau user: with a separate agent user they stay out of its runner.
  const exec = projectExecIsolated() ? execFileAsync : projectExecFile;
  return exec(file, args, { cwd: options.cwd, env: options.env, timeout: options.timeout || 300_000, maxBuffer: 1024 * 1024 });
}

export class ModuleService {
  constructor({
    workspaceRoot,
    store,
    homeDir = os.homedir(),
    run = defaultRun,
    onActionComplete = null,
    onBuildComplete = null,
    listProjectAgents = async () => [],
    submitAgent = async () => {},
    findAdb = null,
    findNpm = null,
    findJavaHome = null,
    resolveProject = null,
    folderTrusted = null,
    sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
    buildPollInterval = 2000,
    buildTimeout = 30 * 60_000,
  }) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.store = store;
    this.homeDir = path.resolve(homeDir);
    this.run = run;
    this.onActionComplete = onActionComplete;
    // resolveProject(projectId) → { root, trusted } | null. trusted = an admin's project, the only ones that may drive host units.
    this.resolveProject = resolveProject;
    // folderTrusted(dir): the folder belongs to an admin (no member owns a project there).
    this.folderTrusted = folderTrusted;
    this.actionRuns = new Map();
    this.deviceBuilds = new DeviceBuilds({
      modules: this,
      run,
      homeDir: this.homeDir,
      onBuildComplete,
      listProjectAgents,
      submitAgent,
      findAdb,
      findNpm,
      findJavaHome,
      sleep,
      pollIntervalMs: buildPollInterval,
      timeoutMs: buildTimeout,
    });
  }

  async normalize(raw, projectRoot, manifestPath, projectEntries) {
    if (!raw || !MODULE_PATTERN.test(raw.id)) throw publicError("invalid-module-id", "Invalid module ID.");
    const resolvedRoot = path.resolve(projectRoot);
    const named = projectEntries.filter(([, project]) => project.name.toLocaleLowerCase("fr-FR") === String(raw.project || "").trim().toLocaleLowerCase("fr-FR"));
    const projectMatch = named.find(([id]) => this.bindable(id, resolvedRoot));
    if (!projectMatch) return null;
    const [projectId] = projectMatch;
    const trusted = this.trustedProject(projectId) && this.trustedFolder(resolvedRoot);
    const workingDirectory = path.resolve(resolvedRoot, raw.workingDirectory || ".");
    if (!isInside(resolvedRoot, workingDirectory)) throw publicError("module-folder-outside-project", "Module folder outside project.");
    const stat = await fs.stat(workingDirectory);
    if (!stat.isDirectory()) throw publicError("invalid-module-folder", "Invalid module folder.");
    const controlUnits = trusted ? validateUnits(raw.controlUnits) : [];
    const links = externalLinks(raw.links);
    const knowledge = knowledgeSource(raw.knowledge);
    const deviceBuild = deviceBuildConfig(raw.deviceBuild, raw.id, resolvedRoot);
    const chat = chatConfig(raw.chat, workingDirectory);
    // Units, planning and board files reach the host account's systemd and home: admins' projects only.
    const board = trusted ? boardConfig(raw.board, this.homeDir) : null;
    const tracker = trackerConfig(raw.tracker);
    if (!controlUnits.length && !links.length && !knowledge && !deviceBuild && !raw.actions?.length && !(trusted && raw.planning?.length) && !board && !tracker) throw publicError("empty-module", "Module has no control, link, knowledge, or device build.");
    const primaryUnit = raw.primaryUnit || controlUnits[0] || null;
    if (primaryUnit && !controlUnits.includes(primaryUnit)) throw publicError("invalid-module-main-unit", "Invalid module main unit.");
    const schedules = (trusted && Array.isArray(raw.schedules) ? raw.schedules : []).slice(0, 12).map((schedule) => {
      if (!MODULE_PATTERN.test(schedule.id) || !UNIT_PATTERN.test(schedule.unit) || !controlUnits.includes(schedule.unit) || !TIME_PATTERN.test(schedule.defaultTime)) throw publicError("invalid-module-schedule-time", "Invalid module schedule time.");
      return { id: schedule.id, label: cleanText(schedule.label, schedule.id, 50), unit: schedule.unit, defaultTime: schedule.defaultTime };
    });
    const actions = (Array.isArray(raw.actions) ? raw.actions : []).slice(0, 12).map((action) => {
      const file = path.resolve(String(action.command?.file || ""));
      const args = action.command?.args;
      if (!MODULE_PATTERN.test(action.id) || !path.isAbsolute(String(action.command?.file || "")) || !EXECUTABLE_ROOTS.some((root) => file.startsWith(root)) || !Array.isArray(args) || args.length > 30 || args.some((arg) => typeof arg !== "string" || arg.length > 300)) throw publicError("invalid-module-action", "Invalid module action.");
      const longRunning = action.longRunning === true;
      const input = longRunning && action.input ? actionInput(action.input, args) : null;
      const resumeArgs = longRunning && action.resumeArgs ? actionArgs(action.resumeArgs) : null;
      const progressFile = longRunning && action.progressFile ? path.resolve(workingDirectory, String(action.progressFile)) : null;
      if (progressFile && (!isInside(workingDirectory, progressFile) || !progressFile.endsWith(".json"))) throw publicError("invalid-action-progress", "Invalid action progress.");
      return {
        id: action.id,
        label: cleanText(action.label, action.id, 50),
        description: cleanText(action.description, "", 140),
        confirm: action.confirm ? cleanText(action.confirm, "", 180) : null,
        tone: ["primary", "neutral", "danger"].includes(action.tone) ? action.tone : "neutral",
        command: { file, args: [...args], timeout: Math.min(Math.max(Number(action.command.timeout) || 300_000, 1000), 900_000) },
        ...(longRunning ? { longRunning, input, resumeArgs, progressFile } : {}),
      };
    });
    return {
      id: `${projectId}--${raw.id}`,
      moduleId: raw.id,
      projectId,
      name: cleanText(raw.name, raw.id, 60),
      description: cleanText(raw.description, "Module projet", 160),
      environment: raw.environment === "production" ? "production" : "development",
      executionHost: cleanText(raw.executionHost, "Ce PC", 80),
      glyph: cleanText(raw.glyph, raw.name?.[0] || "M", 3).toUpperCase(),
      accent: /^#[0-9a-f]{6}$/i.test(raw.accent) ? raw.accent : "#b8ff5e",
      projectRoot: resolvedRoot,
      workingDirectory,
      manifestPath,
      primaryUnit,
      controlUnits,
      schedules,
      actions,
      links,
      knowledge,
      deviceBuild,
      chat,
      board,
      tracker,
      planning: trusted ? planningConfig(raw.planning, this.homeDir) : [],
      setup: raw.setup ? {
        status: raw.setup.status === "required" ? "required" : "ready",
        label: cleanText(raw.setup.label, raw.setup.status === "required" ? "Setup required" : "Ready", 60),
        description: cleanText(raw.setup.description, "", 220),
      } : null,
    };
  }

  async discover(projects) {
    const projectEntries = Object.entries(projects);
    const roots = await fs.readdir(this.workspaceRoot, { withFileTypes: true }).catch(() => []);
    const discovered = [];
    for (const rootEntry of roots.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))) {
      const projectRoot = path.join(this.workspaceRoot, rootEntry.name);
      const modulesDir = path.join(projectRoot, ".noyau", "modules");
      const files = await fs.readdir(modulesDir, { withFileTypes: true }).catch(() => []);
      for (const file of files.filter((entry) => entry.isFile() && entry.name.endsWith(".json"))) {
        const manifestPath = path.join(modulesDir, file.name);
        const stat = await fs.stat(manifestPath);
        if (stat.size > 64 * 1024) continue;
        try {
          const normalized = await this.normalize(JSON.parse(await fs.readFile(manifestPath, "utf8")), projectRoot, manifestPath, projectEntries);
          if (normalized) discovered.push(normalized);
        } catch { /* invalid manifests stay invisible */ }
      }
    }
    // Two folders may carry a manifest for the same project and module: keep one, or list() rewrites the store back and forth on every read.
    const byId = new Map();
    for (const candidate of discovered) {
      const kept = byId.get(candidate.id);
      if (!kept || (!this.homeFolder(kept) && this.homeFolder(candidate))) byId.set(candidate.id, candidate);
    }
    return [...byId.values()];
  }

  homeFolder(candidate) {
    const root = this.resolveProject?.(candidate.projectId)?.root;
    return Boolean(root) && sameDirectory(root, candidate.projectRoot);
  }

  async install(id, projects) {
    const candidate = (await this.discover(projects)).find((module) => module.id === id);
    if (!candidate) throw publicError("module-proposal-not-found", "Module proposal not found.", 404);
    const previous = this.store.get(candidate.id);
    const installed = { ...candidate, installedAt: new Date().toISOString(), ...(previous?.environmentOverride ? { environmentOverride: previous.environmentOverride } : {}) };
    await this.store.set(candidate.id, installed);
    return installed;
  }

  get(id) {
    const module = this.store.get(id);
    if (!module || module.removed) throw publicError("module-not-found", "Module not found.", 404);
    return module;
  }

  trustedProject(projectId) {
    return this.resolveProject ? this.resolveProject(projectId)?.trusted === true : true;
  }

  trustedFolder(dir) {
    return this.folderTrusted ? this.folderTrusted(dir) === true : true;
  }

  // The name alone would let another account's same-named project adopt a folder's module: the folder must be the project's
  // own root, or both must be an admin's (an admin's repository may host modules of another of its projects).
  bindable(projectId, folder) {
    if (!this.resolveProject) return true;
    const project = this.resolveProject(projectId);
    if (!project) return false;
    return sameDirectory(project.root, folder) || (project.trusted === true && this.trustedFolder(folder));
  }

  // Rechecked on every run: a module installed before the project changed hands, or a stale store entry, is not trusted forever.
  assertBound(module) {
    if (!this.bindable(module.projectId, module.projectRoot)) throw publicError("module-detached", "This module is no longer linked to its project. Reinstall it from the project directory.", 403);
  }

  assertUnitControl(module, units) {
    this.assertBound(module);
    if (!this.trustedProject(module.projectId) || !this.trustedFolder(module.projectRoot)) throw publicError("module-admin-required", "Only administrator projects can control systemd services.", 403);
    validateUnits(units);
  }

  // Removal = a marker in the store: the manifest and services stay intact, and the proposal does not come back as a duplicate.
  async remove(id) {
    const module = this.get(id);
    await this.store.set(id, { id, projectId: module.projectId, name: module.name, glyph: module.glyph, accent: module.accent, description: module.description, removed: true, removedAt: new Date().toISOString(), ...(module.environmentOverride ? { environmentOverride: module.environmentOverride } : {}) });
  }

  // The user's Production/Modules choice, which wins over the manifest (null = back to the manifest).
  async setEnvironment(id, environment) {
    const module = this.get(id);
    const next = environment === "production" || environment === "development" ? environment : null;
    const { environmentOverride, ...rest } = module;
    await this.store.set(id, next ? { ...rest, environmentOverride: next } : rest);
    return this.payload(this.get(id));
  }

  async systemctl(args) {
    return this.run("/usr/bin/systemctl", ["--user", ...args], { timeout: 30_000 });
  }

  async inspect(module) {
    if (!module.controlUnits?.length) return [];
    try {
      const { stdout } = await this.systemctl(["show", ...module.controlUnits, "--no-pager", "--property=Id,ActiveState,UnitFileState,NextElapseUSecRealtime,TimersCalendar"]);
      return parseSystemdShow(stdout);
    } catch {
      return [];
    }
  }

  // One systemctl call for every module of a listing instead of one per module; null when it fails, so each module asks on its own.
  async inspectMany(modules) {
    const units = [...new Set(modules.flatMap((module) => module.controlUnits || []))];
    if (!units.length) return new Map();
    try {
      const { stdout } = await this.systemctl(["show", ...units, "--no-pager", "--property=Id,ActiveState,UnitFileState,NextElapseUSecRealtime,TimersCalendar"]);
      const states = parseSystemdShow(stdout);
      return new Map(modules.map((module) => [module.id, states.filter((state) => module.controlUnits?.includes(state.Id))]));
    } catch {
      return null;
    }
  }

  // Light, for monitoring: systemctl show only, no discover and no builds.
  async failedModules(projectIds) {
    const wanted = new Set(projectIds);
    const modules = Object.values(this.store.all()).filter((module) => wanted.has(module.projectId) && !module.removed && module.controlUnits?.length);
    const results = await Promise.all(modules.map(async (module) => {
      // Not through inspect(): a failing systemctl must surface, not look like "nothing failed".
      const { stdout } = await this.systemctl(["show", ...module.controlUnits, "--no-pager", "--property=Id,ActiveState"]);
      const failed = parseSystemdShow(stdout).filter((state) => state.ActiveState === "failed").map((state) => state.Id);
      return failed.length ? { id: module.id, projectId: module.projectId, name: module.name, units: failed } : null;
    }));
    return results.filter(Boolean);
  }

  async payload(module, inspected = null) {
    const states = inspected || await this.inspect(module);
    const primary = states.find((state) => state.Id === module.primaryUnit);
    const controllable = Boolean(module.controlUnits?.length);
    const setupRequired = module.setup?.status === "required";
    const deviceBuild = module.deviceBuild ? await this.deviceBuilds.payload(module) : null;
    return {
      id: module.id,
      projectId: module.projectId,
      name: module.name,
      description: module.description,
      environment: module.environmentOverride || module.environment || "development",
      defaultEnvironment: module.environment || "development",
      executionHost: module.executionHost || "Ce PC",
      glyph: module.glyph,
      accent: module.accent,
      controllable,
      enabled: controllable ? primary?.ActiveState === "active" : !setupRequired,
      state: controllable ? primary?.ActiveState || "unknown" : setupRequired ? "setup-required" : "ready",
      setup: module.setup || null,
      links: module.links || [],
      knowledge: module.knowledge || null,
      chat: await readModuleChat(module),
      board: await readModuleBoard(module),
      tracker: module.tracker || null,
      hasPlanning: Boolean(module.planning?.length),
      deviceBuild,
      schedules: (module.schedules || []).map((schedule) => {
        const state = states.find((item) => item.Id === schedule.unit);
        return { id: schedule.id, label: schedule.label, time: timerTime(state?.TimersCalendar, schedule.defaultTime), active: state?.ActiveState === "active", nextRun: state?.NextElapseUSecRealtime || null };
      }),
      actions: await Promise.all((module.actions || []).map((action) => this.actionPayload(module, action))),
    };
  }

  async list(projects) {
    const projectIds = new Set(Object.keys(projects));
    const discovered = await this.discover(projects);
    for (const candidate of discovered) {
      const installed = this.store.get(candidate.id);
      if (!installed || installed.removed) continue;
      const refreshed = { ...candidate, installedAt: installed.installedAt, actionRuns: installed.actionRuns || {}, buildRun: installed.buildRun || null, ...(installed.environmentOverride ? { environmentOverride: installed.environmentOverride } : {}) };
      if (JSON.stringify(refreshed) !== JSON.stringify(installed)) await this.store.set(candidate.id, refreshed);
    }
    const installed = Object.values(this.store.all()).filter((module) => projectIds.has(module.projectId) && !module.removed);
    const inspected = await this.inspectMany(installed);
    const payloads = await Promise.all(installed.map((module) => this.payload(module, inspected?.get(module.id))));
    payloads.sort((a, b) => (b.deviceBuild ? 1 : 0) - (a.deviceBuild ? 1 : 0));
    const proposals = discovered.filter((candidate) => !this.store.get(candidate.id)).map((candidate) => ({ id: candidate.id, projectId: candidate.projectId, name: candidate.name, description: candidate.description, glyph: candidate.glyph, accent: candidate.accent, environment: candidate.environment, executionHost: candidate.executionHost }));
    proposals.sort((a, b) => (b.id.includes("build") ? 1 : 0) - (a.id.includes("build") ? 1 : 0));
    const removed = Object.values(this.store.all())
      .filter((module) => module.removed && projectIds.has(module.projectId) && discovered.some((candidate) => candidate.id === module.id))
      .map((module) => ({ id: module.id, projectId: module.projectId, name: module.name, glyph: module.glyph, accent: module.accent, description: module.description }));
    return { modules: payloads, proposals, removed };
  }

  // Read-only: systemctl show + systemd-analyze calendar, never start/restart (a Persistent timer would publish).
  async planning(projectId, { days = 3, pastHours = 24, now = new Date() } = {}) {
    const until = new Date(now.getTime() + days * 86_400_000);
    const since = new Date(now.getTime() - pastHours * 3_600_000);
    const modules = Object.values(this.store.all()).filter((module) => module.projectId === projectId && !module.removed && module.planning?.length);
    const entries = modules.flatMap((module) => module.planning.map((entry) => ({ module, entry })));
    const timers = [...new Set(entries.map(({ entry }) => entry.unit).filter(Boolean))];
    let states = new Map();
    if (timers.length) {
      try {
        const { stdout } = await this.systemctl(["show", ...timers, "--no-pager", "--property=Id,LoadState,ActiveState,UnitFileState,Unit,TimersCalendar,RandomizedDelayUSec,NextElapseUSecRealtime"]);
        states = parseTimerShow(stdout);
      } catch { /* unreadable timers: empty planning rather than an error */ }
    }
    const serviceOf = (entry) => states.get(entry.unit)?.Unit || (entry.unit ? entry.unit.replace(/\.timer$/, ".service") : null);
    const envServices = [...new Set(entries.filter(({ entry }) => entry.enabledEnv).map(({ entry }) => serviceOf(entry)).filter(Boolean))];
    const environments = new Map();
    if (envServices.length) {
      try {
        const { stdout } = await this.systemctl(["show", ...envServices, "--no-pager", "--property=Id,Environment"]);
        for (const [id, state] of parseTimerShow(stdout)) environments.set(id, parseEnvironment(state.Environment));
      } catch { /* unknown environment: treated as switched off */ }
    }
    const journalServices = [...new Set(entries.filter(({ entry }) => entry.kind !== "queue" && entry.unit).map(({ entry }) => serviceOf(entry)))];
    let runs = new Map();
    if (journalServices.length) {
      try {
        const { stdout } = await this.run("/usr/bin/journalctl", ["--user", ...journalServices.flatMap((unit) => ["-u", unit]), "JOB_TYPE=start", `--since=@${Math.floor(since.getTime() / 1000)}`, "-o", "json", "--output-fields=JOB_TYPE,JOB_RESULT,USER_UNIT,UNIT", "--no-pager"], { timeout: 15_000 });
        runs = parseJournalRuns(stdout);
      } catch { /* unreadable journal: no history */ }
    }
    const iterations = Math.min(200, days * 24 * 6 + 4);
    const calendarCache = new Map();
    const occurrencesOf = async (calendar) => {
      if (!calendarCache.has(calendar)) {
        calendarCache.set(calendar, this.run("/usr/bin/systemd-analyze", ["calendar", `--iterations=${iterations}`, `--base-time=@${Math.floor(now.getTime() / 1000)}`, calendar], { timeout: 10_000 })
          .then(({ stdout }) => parseCalendarIterations(stdout))
          .catch(() => []));
      }
      return calendarCache.get(calendar);
    };
    const boostFiles = new Map();
    for (const { entry } of entries.filter(({ entry }) => entry.boost)) {
      if (!boostFiles.has(entry.boost.file)) boostFiles.set(entry.boost.file, await readBoosts(entry.boost.file));
    }
    const boostState = (entry) => boostFiles.get(entry.boost.file) || { slots: {}, occurrences: {} };
    const boosts = entries.filter(({ entry }) => entry.boost && !entry.boost.group).map(({ module, entry }) => ({ moduleId: module.id, entryId: entry.id, label: entry.label, keys: entry.boost.keys, enabled: entry.boost.keys.every((key) => boostState(entry).slots[key] === true), accent: module.accent }));
    // Per-occurrence button: only on the boostable slot ("at"), read-only for the past.
    const occurrenceBoost = (entry, date, past) => {
      if (!entry.boost?.group || (entry.boost.at && !nearTime(date, entry.boost.at))) return {};
      const boostKey = `${parisDate(date)}:${entry.boost.group}`;
      return { boostKey, boost: boostState(entry).occurrences[boostKey] === true, boostable: !past };
    };
    const items = [];
    const unscheduled = [];
    for (const { module, entry } of entries) {
      if (entry.kind === "boost") continue;
      const state = entry.unit ? states.get(entry.unit) : null;
      const service = serviceOf(entry);
      const installed = !entry.unit || (state && state.LoadState !== "not-found");
      const envValue = entry.enabledEnv ? environments.get(service)?.[entry.enabledEnv] : null;
      const envOff = Boolean(entry.enabledEnv) && !["1", "true", "yes"].includes(String(envValue ?? "").toLowerCase());
      const active = (entry.unit ? state?.ActiveState === "active" : true) && !envOff;
      const proposal = await readPlanningState(entry);
      const base = { moduleId: module.id, moduleName: module.name, accent: module.accent, entryId: entry.id, label: entry.label, kind: entry.kind, channels: entry.channels, unit: entry.unit, active };
      const reason = !installed ? "timer not installed" : envOff ? `${entry.enabledEnv}=${envValue ?? "absent"}` : state?.ActiveState !== "active" && entry.unit ? "timer stopped" : "";
      for (const run of (service && entry.kind !== "queue" ? runs.get(service) : null) || []) {
        items.push({ ...base, ...slotFor(entry, new Date(run.startedAt)), ...occurrenceBoost(entry, new Date(run.startedAt), true), at: run.startedAt, finishedAt: run.finishedAt, past: true, result: run.result });
      }
      if (entry.kind === "queue") {
        for (const occurrence of await queuePast(entry, since, now)) items.push({ ...base, ...occurrence });
        for (const occurrence of await queueOccurrences(entry, now, until)) items.push({ ...base, ...occurrence });
        continue;
      }
      // A stopped or missing timer publishes nothing: one status line instead of fictitious slots.
      if (!installed || envOff || !state?.calendars?.length) {
        unscheduled.push({ ...base, active: false, reason: reason || "not scheduled", preview: proposal?.preview || "", proposalStatus: proposal?.status || "" });
        continue;
      }
      const randomized = delayMinutes(state.RandomizedDelayUSec);
      for (const calendar of state.calendars) {
        for (const at of await occurrencesOf(calendar)) {
          if (at > until) break;
          if (at >= now) items.push({ ...base, ...slotFor(entry, at), ...occurrenceBoost(entry, at, false), at: at.toISOString(), randomizedMinutes: randomized || 0, preview: proposal?.byAt?.[parisKey(at)] || proposal?.preview || "", reason });
        }
      }
    }
    items.sort((a, b) => a.at.localeCompare(b.at));
    return { from: since.toISOString(), now: now.toISOString(), until: until.toISOString(), items: items.slice(0, 300), unscheduled, boosts };
  }

  async setBoost(projectId, moduleId, entryId, enabled, date = null, now = new Date()) {
    const module = this.get(moduleId);
    if (module.projectId !== projectId) throw publicError("module-not-found", "Module not found.", 404);
    const entry = (module.planning || []).find((item) => item.id === entryId);
    if (!entry?.boost) throw publicError("boost-not-found", "Boost not found.", 404);
    if (!entry.boost.group) {
      await writeBoost(entry.boost.file, { slots: entry.boost.keys, enabled: enabled === true }, { now });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) throw publicError("invalid-boost-date", "Invalid boost date.");
    // The script reads the day's key when it publishes: a past date would be useless.
    if (date < parisDate(now)) throw publicError("past-occurrence-boost-cannot-be-edited", "Past occurrence: boost cannot be edited.");
    await writeBoost(entry.boost.file, { occurrence: `${date}:${entry.boost.group}`, enabled: enabled === true }, { now });
  }

  async boardMedia(id, name) {
    return boardMedia(this.get(id), name);
  }

  async chatDay(id, day) {
    const module = this.get(id);
    if (!module.chat) throw publicError("module-has-no-messaging", "Module has no messaging.");
    return readModuleChat(module, { day: day ? String(day) : null });
  }

  async setEnabled(id, enabled) {
    const module = this.get(id);
    if (!module.controlUnits?.length) throw publicError("module-has-no-controllable-service", "Module has no controllable service.");
    if (enabled && module.setup?.status === "required") throw new Error(module.setup.description || "Setup required avant activation.");
    this.assertUnitControl(module, module.controlUnits);
    await this.systemctl([enabled ? "enable" : "disable", "--now", ...module.controlUnits]);
    return this.payload(module);
  }

  async setSchedule(id, scheduleId, time) {
    if (!TIME_PATTERN.test(String(time))) throw publicError("invalid-time", "Invalid time.");
    const module = this.get(id);
    const schedule = module.schedules.find((item) => item.id === scheduleId);
    if (!schedule) throw publicError("schedule-not-found", "Schedule not found.", 404);
    this.assertUnitControl(module, [schedule.unit]);
    const overrideDir = path.join(this.homeDir, ".config", "systemd", "user", `${schedule.unit}.d`);
    await fs.mkdir(overrideDir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(overrideDir, "noyau.conf"), `[Timer]\nOnCalendar=\nOnCalendar=*-*-* ${time}:00 Europe/Paris\n`, { mode: 0o600 });
    await this.systemctl(["daemon-reload"]);
    await this.systemctl(["try-restart", schedule.unit]);
    return this.payload(module);
  }

  async saveActionRun(moduleId, actionId, run) {
    const current = this.get(moduleId);
    await this.store.set(moduleId, { ...current, actionRuns: { ...current.actionRuns, [actionId]: run } });
  }

  requestBuild(id, options) {
    return this.deviceBuilds.request(id, options);
  }

  refreshBuilds(id) {
    return this.deviceBuilds.refresh(id);
  }

  buildFile(id, buildId) {
    return this.deviceBuilds.file(id, buildId);
  }

  async loadModuleEnv(module) {
    const host = Object.fromEntries(ACTION_ENV.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
    return { ...host, ...(await this.loadDotEnv(module)) };
  }

  async loadDotEnv(module) {
    const env = {};
    const candidates = [
      module.projectRoot ? path.join(module.projectRoot, ".env") : null,
      module.workingDirectory ? path.join(module.workingDirectory, ".env") : null,
    ].filter(Boolean);
    for (const file of candidates) {
      try {
        const raw = await fs.readFile(file, "utf8");
        for (const line of raw.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const eq = trimmed.indexOf("=");
          if (eq === -1) continue;
          const key = trimmed.slice(0, eq).trim();
          const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
          if (key) env[key] = val;
        }
      } catch { /* missing or unreadable .env */ }
    }
    return env;
  }

  async actionPayload(module, action) {
    const { id, label, description, confirm, tone } = action;
    if (!action.longRunning) return { id, label, description, confirm, tone, run: this.actionRuns.get(`${module.id}:${id}`) || module.actionRuns?.[id] || null };
    return { id, label, description, confirm, tone, longRunning: true, input: action.input || null, run: await this.longActionState(module, action) };
  }

  actionUnit(module, action) {
    return `noyau-action-${module.id}-${action.id}.service`;
  }

  // Long action = transient systemd unit: survives Noyau restarts, with no time limit.
  async longActionState(module, action) {
    let active = "inactive";
    try {
      const { stdout = "" } = await this.systemctl(["show", this.actionUnit(module, action), "--property=ActiveState"]);
      active = stdout.match(/ActiveState=(\w+)/)?.[1] || "inactive";
    } catch { /* missing unit = inactive */ }
    let progress = null;
    if (action.progressFile) {
      try { progress = JSON.parse(await fs.readFile(action.progressFile, "utf8")); } catch { /* no job yet */ }
    }
    const running = ["active", "activating", "reloading"].includes(active);
    const stopping = active === "deactivating";
    const total = Math.max(0, Number(progress?.total) || 0);
    const done = Math.min(total, Math.max(0, Number(progress?.done) || 0));
    if (!running && !stopping && !progress) return null;
    const state = running ? "running" : stopping ? "stopping" : progress?.state === "done" ? "success" : progress?.state === "error" ? "error" : "stopped";
    const counts = progress?.counts && typeof progress.counts === "object" ? Object.fromEntries(Object.entries(progress.counts).slice(0, 8).map(([key, value]) => [cleanText(key, "", 20), Number(value) || 0])) : null;
    return {
      state,
      startedAt: progress?.startedAt || null,
      finishedAt: running || stopping ? null : progress?.finishedAt || null,
      progress: progress ? {
        done,
        total,
        current: progress.current ? cleanText(progress.current, "", 80) : null,
        phase: progress.phase ? cleanText(progress.phase, "", 30) : null,
        nextAt: running && progress.nextAt ? String(progress.nextAt).slice(0, 40) : null,
        counts,
      } : null,
      output: progress?.error ? cleanText(progress.error, "", 300) : "",
      resumable: Boolean(!running && !stopping && action.resumeArgs && progress && progress.state !== "done" && done < total),
    };
  }

  async startLongAction(module, action, options = {}) {
    const current = await this.longActionState(module, action);
    if (["running", "stopping"].includes(current?.state)) throw publicError("action-already-in-progress", "Action already in progress.");
    let args;
    if (options.resume) {
      if (!current?.resumable) throw publicError("nothing-to-resume", "Nothing to resume.");
      args = action.resumeArgs;
    } else {
      args = action.command.args;
      if (action.input) {
        const value = Number(options.input);
        if (!Number.isInteger(value) || value < action.input.min || value > action.input.max) throw new Error(`${action.input.label} : entre ${action.input.min} et ${action.input.max}.`);
        args = args.map((arg) => arg.replaceAll("{input}", String(value)));
      }
    }
    const env = { ...(await this.loadDotEnv(module)), PYTHONUNBUFFERED: "1" };
    const envArgs = Object.entries(env).filter(([key]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)).map(([key, value]) => `--setenv=${key}=${value}`);
    const command = projectCommand(action.command.file, args, { cwd: module.workingDirectory });
    await this.run("/usr/bin/systemd-run", [
      "--user", `--unit=${this.actionUnit(module, action)}`, "--collect", "--quiet",
      `--working-directory=${module.workingDirectory}`, "-p", "TimeoutStopSec=180", ...envArgs,
      command.file, ...command.args,
    ], { timeout: 30_000 });
    return { state: "running", startedAt: new Date().toISOString() };
  }

  async stopAction(id, actionId) {
    const module = this.get(id);
    const action = module.actions.find((item) => item.id === actionId);
    if (!action?.longRunning) throw publicError("action-cannot-be-interrupted", "Action cannot be interrupted.");
    await this.systemctl(["stop", "--no-block", this.actionUnit(module, action)]);
    return this.longActionState(module, action);
  }

  runAction(id, actionId, options = {}) {
    const module = this.get(id);
    const action = module.actions.find((item) => item.id === actionId);
    if (!action) throw publicError("action-not-found", "Action not found.", 404);
    this.assertBound(module);
    if (action.longRunning) return this.startLongAction(module, action, options);
    const key = `${module.id}:${action.id}`;
    if (this.actionRuns.get(key)?.state === "running") throw publicError("action-already-in-progress", "Action already in progress.");
    const run = { state: "running", startedAt: new Date().toISOString() };
    this.actionRuns.set(key, run);
    void this.saveActionRun(module.id, action.id, run).catch(swallow("module.action-run.save"));
    void (async () => {
      let result;
      try {
        const env = await this.loadModuleEnv(module);
        const { stdout = "", stderr = "" } = await this.run(action.command.file, action.command.args, { cwd: module.workingDirectory, env, timeout: action.command.timeout });
        result = { state: "success", startedAt: run.startedAt, finishedAt: new Date().toISOString(), output: String(stdout || stderr).trim().slice(-500) };
      } catch (error) {
        result = { state: "error", startedAt: run.startedAt, finishedAt: new Date().toISOString(), output: String(error.stderr || error.message).trim().slice(-500) };
      }
      this.actionRuns.set(key, result);
      await this.saveActionRun(module.id, action.id, result).catch(swallow("module.action-run.save"));
      try {
        await this.onActionComplete?.({ module, action, result });
      } catch { /* notification failure does not change action result */ }
    })();
    return run;
  }
}

export { parseSystemdShow, timerTime };
