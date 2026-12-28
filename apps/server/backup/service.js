// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Automatic backup of this Noyau: settings, the kept key, the schedule, what the last run gave, the alerts, and the
// restore that waits for the next start.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../json-file.js";
import { applySelection, CATEGORIES, DEFAULT_LIMIT_BYTES, estimate, NOT_COVERED, selection } from "./catalogue.js";
import { backupError, newRecoveryKey, parseRecoveryKey } from "./format.js";
import { Repository, repositoryPath } from "./repository.js";
import { collect, prune, RETENTION, runBackup } from "./run.js";
import { standbyState } from "../peer/member.js";
import { takeoverUnfinished } from "../peer/takeover.js";
import { cancelRestore, describeSnapshot, pendingRestore, preview, stage } from "./restore.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FULL_CHECK_MS = 7 * DAY;
const DEFAULTS = { enabled: false, destination: "", encrypted: true, option: "everything", custom: {}, limitBytes: DEFAULT_LIMIT_BYTES, intervalHours: 24, retention: RETENTION };
const INTERVALS = [1, 6, 12, 24, 168];
const SET_ASIDE = /^before-restore-[\w-]+$/;
const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
const missing = (error) => { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; return null; };
const bounded = (value, fallback, min, max) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);

export class BackupService {
  /** @type {{ dataDir: string, home: string, workspaceRoot: string, projects: () => { id: string, name?: string, root: string }[], uploadNames: () => Record<string, string>,
   *   flush?: () => Promise<any>, notify: (entry: any) => any, now: () => number, log: (message: string) => void,
   *   outgoing: { current: () => { since: string | null } | null, release: () => Promise<any> } | null }} */
  #options;
  /**
   * @param {{ dataDir: string, home?: string, workspaceRoot?: string, projects?: () => { id: string, name?: string, root: string }[],
   *   uploadNames?: () => Record<string, string>, flush?: () => Promise<any>,
   *   notify?: (entry: { kind: string, level?: string, title: string, body: string, tag: string, url: string }) => any,
   *   now?: () => number, log?: (message: string) => void,
   *   outgoing?: { current: () => { since: string | null } | null, release: () => Promise<any> } | null }} options
   */
  constructor({ dataDir, home = os.homedir(), workspaceRoot = "", projects = () => [], uploadNames = () => ({}), flush, notify = () => {}, now = Date.now, log = () => {}, outgoing = null }) {
    this.#options = { dataDir, home, workspaceRoot, projects, uploadNames, flush, notify, now, log, outgoing };
    this.folder = path.join(dataDir, "backup");
    /** @type {{ done: number, total: number, startedAt: string } | null} */
    this.progress = null;
    this.pendingSetup = null;
    this.timer = null;
  }

  file(name) { return path.join(this.folder, name); }
  async settings() { return { ...DEFAULTS, ...await readJsonFile(this.file("settings.json"), {}) }; }
  async state() { return readJsonFile(this.file("state.json"), {}); }
  /** One write at a time: `patch` may be a function of what is there, so that nothing asked in between is lost. */
  saveState(patch) {
    const write = async () => {
      const current = await this.state();
      const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
      await writeJsonAtomic(this.file("state.json"), next);
      return next;
    };
    const done = (this.writing || Promise.resolve()).then(write, write);
    this.writing = done;
    return done;
  }
  async saveSettings(settings) { await writeJsonAtomic(this.file("settings.json"), settings); return settings; }
  async key() { const text = await fs.readFile(this.file("key"), "utf8").catch(missing); return text ? Buffer.from(text.trim(), "base64") : null; }
  async instanceId() { return (await fs.readFile(path.join(this.#options.dataDir, "instance-id"), "utf8").catch(missing))?.trim() || os.hostname(); }
  async root(destination) { return repositoryPath(destination, await this.instanceId()); }

  /** The destination must exist: Noyau never creates it, so an unmounted disk fails instead of filling this one. */
  async checkDestination(destination) {
    const folder = String(destination || "").trim();
    if (!path.isAbsolute(folder)) throw backupError("destination", "Give the full path of a folder.");
    const real = await fs.realpath(folder).catch(missing);
    if (!real || !(await fs.stat(real)).isDirectory()) throw backupError("destination-missing", "This folder does not exist on this machine. Is the disk connected?");
    const data = await fs.realpath(this.#options.dataDir);
    if (inside(real, data)) throw backupError("destination", "A backup cannot be kept inside the data it saves.");
    for (const project of this.#options.projects()) if (project.root && inside(real, path.resolve(project.root))) throw backupError("destination", "A backup cannot be kept inside a project folder.");
    const probe = path.join(real, `.noyau-write-${crypto.randomBytes(4).toString("hex")}`);
    await fs.writeFile(probe, "").catch(() => { throw backupError("destination", "Noyau cannot write in this folder."); });
    await fs.rm(probe, { force: true });
    return real;
  }

  async sameDisk(destination) {
    const [a, b] = await Promise.all([fs.stat(destination).catch(missing), fs.stat(this.#options.dataDir).catch(missing)]);
    return Boolean(a && b && a.dev === b.dev);
  }

  /** First step of choosing a destination: for an encrypted backup, the recovery key to write down. */
  async prepare({ destination, encrypted = true }) {
    const folder = await this.checkDestination(destination);
    const existing = await Repository.describe(await this.root(folder));
    if (existing && encrypted && !existing.encrypted) throw backupError("downgraded", "The backup already in this folder is not encrypted. Turn encryption off to use it, or choose another folder.", 409);
    const recoveryKey = encrypted && !existing ? newRecoveryKey() : null;
    const groups = recoveryKey?.split("-") || [];
    this.pendingSetup = { destination: folder, encrypted: existing ? existing.encrypted : Boolean(encrypted), recoveryKey, ask: recoveryKey ? crypto.randomInt(groups.length) : null };
    return { destination: folder, encrypted: this.pendingSetup.encrypted, existing: Boolean(existing), recoveryKey, askGroup: this.pendingSetup.ask === null ? null : this.pendingSetup.ask + 1, sameDisk: await this.sameDisk(folder) };
  }

  /** Second step: the typed group (or the key of an existing backup) turns automatic backup on. */
  async activate({ confirmation = "", choice = {} } = {}) {
    const setup = this.pendingSetup;
    if (!setup) throw backupError("setup", "Choose the destination again.");
    const root = await this.root(setup.destination);
    const typed = String(confirmation).trim().toUpperCase();
    let key = null;
    if (await Repository.describe(root)) {
      const info = await Repository.describe(root);
      if (info.encrypted) key = (await Repository.open(root, { recoveryKey: confirmation })).key;
    } else {
      if (setup.encrypted) {
        if (!setup.recoveryKey || typed !== setup.recoveryKey.split("-")[setup.ask]) throw backupError("confirmation", "This is not the group asked for. Check the key you wrote down.");
        key = crypto.randomBytes(32);
      }
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      await Repository.create(root, { key, recoveryKey: setup.recoveryKey });
    }
    if (key) await writeFileAtomic(this.file("key"), `${key.toString("base64")}\n`);
    else await fs.rm(this.file("key"), { force: true });
    this.pendingSetup = null;
    await this.saveSettings(this.clean({ ...await this.settings(), ...choice, destination: setup.destination, encrypted: Boolean(key), enabled: true }));
    await this.saveState({ enabledAt: new Date(this.#options.now()).toISOString(), lastRunAt: null, lastGoodAt: null, lastError: null, alertedAt: null, pruneSuspended: false, drops: [], last: null });
    return this.status();
  }

  clean(settings) {
    const option = ["everything", "light", "custom"].includes(settings.option) ? settings.option : "everything";
    const custom = Object.fromEntries([...CATEGORIES, "largeFiles"].filter((name) => typeof settings.custom?.[name] === "boolean").map((name) => [name, settings.custom[name]]));
    const retention = settings.retention || {};
    return {
      enabled: settings.enabled === true, destination: settings.destination, encrypted: settings.encrypted !== false, option, custom,
      limitBytes: bounded(settings.limitBytes, DEFAULT_LIMIT_BYTES, 1024 * 1024, 100 * 1024 * 1024 * 1024),
      intervalHours: INTERVALS.includes(settings.intervalHours) ? settings.intervalHours : 24,
      retention: { allDays: bounded(retention.allDays, RETENTION.allDays, 1, 30), daily: bounded(retention.daily, RETENTION.daily, 1, 90), weekly: bounded(retention.weekly, RETENTION.weekly, 0, 104), monthly: bounded(retention.monthly, RETENTION.monthly, 0, 120) },
    };
  }

  /** Schedule, choice and retention. Destination and encryption only change through prepare and activate. */
  async update(patch) {
    const current = await this.settings();
    const allowed = Object.fromEntries(["enabled", "option", "custom", "limitBytes", "intervalHours", "retention"].filter((name) => patch[name] !== undefined).map((name) => [name, patch[name]]));
    if (allowed.enabled && !current.destination) throw backupError("setup", "Choose a destination first.");
    await this.saveSettings(this.clean({ ...current, ...allowed }));
    return this.status();
  }

  /** A lost recovery key is replaced from the machine that still has the key of the backup. */
  async replaceRecoveryKey() {
    const settings = await this.settings();
    const key = await this.key();
    if (!settings.destination || !key) throw backupError("setup", "This backup is not encrypted.");
    const repository = await Repository.open(await this.root(settings.destination), { key });
    const recoveryKey = newRecoveryKey();
    await repository.rewrap(recoveryKey);
    parseRecoveryKey(recoveryKey);
    return { recoveryKey };
  }

  async estimate(choice = {}) {
    const settings = this.clean({ ...await this.settings(), ...choice });
    const encrypted = choice.encrypted ?? settings.encrypted;
    const found = await collect({ dataDir: this.#options.dataDir, home: this.#options.home, projects: this.#options.projects(), uploadNames: this.#options.uploadNames() });
    const { included, excluded } = applySelection(found.items, selection(settings, encrypted), encrypted);
    const totals = estimate(included);
    return { totals, bytes: included.reduce((sum, item) => sum + item.size, 0), files: included.length, repositories: found.repositories.length,
      excluded: excluded.filter((item) => item.reason !== "notChosen").slice(0, 200) };
  }

  /** Runs one backup now. A second call while one runs returns without starting another. */
  async run() {
    if (this.progress) return this.status();
    const settings = await this.settings();
    if (!settings.destination) throw backupError("setup", "Choose a destination first.");
    const startedAt = new Date(this.#options.now()).toISOString();
    this.progress = { done: 0, total: 0, startedAt };
    let release = null;
    try {
      const repository = await this.openOwn(settings);
      release = await repository.lock();
      const previous = (await repository.readAll({ first: true })).snapshots[0]?.manifest || null;
      const state = await this.state();
      const result = await runBackup(repository, {
        dataDir: this.#options.dataDir, home: this.#options.home, workspaceRoot: this.#options.workspaceRoot, projects: this.#options.projects(), uploadNames: this.#options.uploadNames(),
        choice: settings, previous, forget: state.forget || [], suspended: Boolean(state.pruneSuspended), flush: this.#options.flush,
        onProgress: (done, total) => { this.progress = { done, total, startedAt }; },
      });
      // Read again: the person may have confirmed or asked to forget something while the backup ran.
      const latest = await this.state();
      const suspended = Boolean(latest.pruneSuspended) || result.drops.length > 0;
      const forgotten = new Set(state.forget || []);
      let lastFullCheckAt = state.lastFullCheckAt || startedAt;
      if (!suspended) {
        const { damaged } = await prune(repository, { now: new Date(this.#options.now()), rules: settings.retention });
        if (damaged) await this.alert("Backup: an older version is damaged", `${damaged} older version${damaged > 1 ? "s" : ""} could not be read and ${damaged > 1 ? "were" : "was"} set aside. The other versions are not affected.`);
        if (this.#options.now() - Date.parse(lastFullCheckAt) >= FULL_CHECK_MS) {
          const bad = await repository.check({ all: true });
          if (bad.length) throw backupError("damaged", `The weekly check found ${bad.length} damaged parts in the backup.`);
          lastFullCheckAt = startedAt;
        }
      }
      const { manifest } = result;
      await this.saveState((current) => ({
        lastRunAt: startedAt, lastError: null, lastFullCheckAt,
        // A confirmation given while old versions were being removed stands.
        pruneSuspended: result.drops.length > 0 || Boolean(current.pruneSuspended), forget: (current.forget || []).filter((file) => !forgotten.has(file)),
        drops: result.drops.length ? result.drops : current.pruneSuspended ? current.drops : [],
        ...(manifest.status === "complete" ? { lastGoodAt: startedAt, alertedAt: null } : {}),
        last: { ...result.summary, name: result.name, at: startedAt, failedItems: manifest.failed.slice(0, 100),
          excludedItems: manifest.excluded.filter((item) => item.reason !== "notChosen").slice(0, 200).map(({ p, name, reason, k, size }) => ({ p, name, reason, k, size })) },
      }));
      if (result.drops.length && !latest.pruneSuspended) {
        await this.alert("Backup: many files disappeared", `${result.drops.map((drop) => `${drop.category}: ${drop.before} → ${drop.after}`).join(", ")}. Nothing is removed from the backups until you confirm.`);
      }
    } catch (error) {
      this.#options.log(`backup failed: ${error.message}`);
      await this.saveState({ lastRunAt: startedAt, lastError: { at: startedAt, code: error.code || "failed", message: String(error.message).slice(0, 300) } });
    } finally {
      await release?.();
      this.progress = null;
    }
    return this.status();
  }

  async alert(title, body) {
    await Promise.resolve(this.#options.notify({ kind: "info", level: "alert", title, body, tag: "backup", url: "/?view=admin&section=stockage" })).catch(() => {});
  }

  /** The last complete backup is older than twice the interval (48 hours at least). */
  stale(settings, state) {
    if (!settings.enabled) return false;
    const since = Date.parse(state.lastGoodAt || state.enabledAt || "");
    return Number.isFinite(since) && this.#options.now() - since > Math.max(2 * settings.intervalHours * HOUR, 2 * DAY);
  }

  async tick() {
    const settings = await this.settings();
    if (!settings.enabled) return;
    const state = await this.state();
    if (!state.lastRunAt || this.#options.now() - Date.parse(state.lastRunAt) >= settings.intervalHours * HOUR) await this.run();
    const after = await this.state();
    if (this.stale(settings, after) && this.#options.now() - Date.parse(after.alertedAt || "1970-01-01") >= DAY) {
      await this.saveState({ alertedAt: new Date(this.#options.now()).toISOString() });
      await this.alert("No recent backup", after.lastError?.message || "The last backups were incomplete. Open Administration, Storage and backups.");
    }
  }

  start({ everyMs = 5 * 60_000, delayMs = 3 * 60_000 } = {}) {
    const tick = () => this.tick().catch((error) => this.#options.log(`backup schedule: ${error.message}`));
    setTimeout(tick, delayMs).unref();
    this.timer = setInterval(tick, everyMs);
    this.timer.unref();
  }

  /** The person has seen the mass drop: retention and removals start again at the next run. */
  async confirmDrops() { await this.saveState({ pruneSuspended: false, drops: [] }); return this.status(); }

  async resumeOutgoing() {
    // Another machine leads this one's group: resuming here would do everything twice.
    if (await standbyState(this.#options.dataDir)) throw backupError("standby", "Another machine took over. Take over here before resuming outgoing actions.", 409);
    // The hold is also what says the restored data is in place: it stays until the takeover is concluded.
    if (await takeoverUnfinished(this.#options.dataDir)) throw backupError("unfinished", "A takeover is not finished. Restart Noyau first.", 409);
    await this.#options.outgoing?.release();
    return this.status();
  }

  /** What restores have set aside: kept until the person deletes it. */
  async setAside() {
    const size = async (file) => {
      const stat = await fs.lstat(file).catch(missing);
      if (!stat?.isDirectory()) return stat?.size || 0;
      let total = 0;
      for (const name of await fs.readdir(file)) total += await size(path.join(file, name));
      return total;
    };
    const names = (await fs.readdir(this.folder).catch(missing) || []).filter((name) => SET_ASIDE.test(name)).sort().reverse();
    return Promise.all(names.map(async (name) => ({ name, path: this.file(name), bytes: await size(this.file(name)) })));
  }

  async deleteSetAside(name) {
    if (!SET_ASIDE.test(String(name))) throw backupError("not-found", "Unknown folder.", 404);
    // While a restore is unfinished, what was set aside is the only copy of today's files.
    if (await pendingRestore(this.#options.dataDir)) throw backupError("restore-unfinished", "A restore is waiting. Cancel it or restart Noyau first.", 409);
    await fs.rm(this.file(name), { recursive: true, force: true });
    return this.status();
  }

  /** Removes one attachment from every backup at the next run. */
  async forget(file) {
    await this.saveState((state) => ({ forget: [...new Set([...(state.forget || []), String(file)])] }));
    return this.status();
  }

  async status() {
    const [settings, state, pending, report] = await Promise.all([this.settings(), this.state(), pendingRestore(this.#options.dataDir), readJsonFile(this.file("restore-report.json"), null)]);
    const available = settings.destination ? Boolean(await Repository.describe(await this.root(settings.destination)).catch(() => null)) : null;
    return {
      settings, progress: this.progress, available, sameDisk: settings.destination ? await this.sameDisk(settings.destination) : false,
      lastRunAt: state.lastRunAt || null, lastGoodAt: state.lastGoodAt || null, last: state.last || null, lastError: state.lastError || null,
      stale: this.stale(settings, state), pruneSuspended: Boolean(state.pruneSuspended), drops: state.drops || [],
      outgoingPaused: this.#options.outgoing?.current() || null, setAside: await this.setAside(), notCovered: NOT_COVERED, pendingRestore: pending ? { snapshot: pending.snapshot, scope: pending.scope, files: pending.ops.length, createdAt: pending.createdAt } : null, restoreReport: report,
    };
  }

  /** The backup of this machine. One that was set up encrypted is never read or written in clear: a plain one in its place is someone else's. */
  async openOwn(settings) {
    const root = await this.root(settings.destination);
    if (!(await Repository.describe(root))) throw backupError("destination-missing", "The backup folder is not there. Is the disk connected?");
    const repository = await Repository.open(root, { key: settings.encrypted ? await this.key() : null });
    if (settings.encrypted && !repository.info.encrypted) throw backupError("downgraded", "The backup in this folder is not encrypted, but this machine set up an encrypted one. Nothing was written or read: check the folder, or set the backup up again.", 409);
    return repository;
  }

  /**
   * Opens a backup to restore from: the configured one, or another folder with its recovery key (a new machine).
   * @param {{ destination?: string, repository?: string, recoveryKey?: string } | null} [from]
   */
  async open(from) {
    const source = from || {};
    if (source.destination) {
      const folder = await this.checkDestination(source.destination);
      const root = repositoryPath(folder, source.repository || await this.instanceId());
      const own = await this.settings();
      if (own.destination && root === await this.root(own.destination)) return this.openOwn(own);
      return Repository.open(root, { recoveryKey: source.recoveryKey || null, key: source.recoveryKey ? null : await this.key() });
    }
    const settings = await this.settings();
    if (!settings.destination) throw backupError("setup", "Choose a destination first.");
    return this.openOwn(settings);
  }

  /** The Noyau backups found in a folder. */
  async inspect(destination) {
    const folder = await this.checkDestination(destination);
    const found = [];
    for (const name of await fs.readdir(path.join(folder, "noyau-backup")).catch(() => [])) {
      const info = await Repository.describe(path.join(folder, "noyau-backup", name)).catch(() => null);
      if (info) found.push({ repository: name, createdAt: info.createdAt, encrypted: info.encrypted });
    }
    return { destination: folder, backups: found };
  }

  async snapshots(source) {
    const repository = await this.open(source);
    const out = [];
    for (const { name, manifest } of (await repository.readAll()).snapshots.reverse()) {
      out.push({ name, createdAt: manifest.createdAt, status: manifest.status, files: manifest.files.length, bytes: manifest.files.reduce((sum, entry) => sum + entry.s, 0), host: { name: manifest.host.name, platform: manifest.host.platform } });
    }
    return out;
  }

  async contents(source, name) {
    const { manifest, projects, conversations } = await describeSnapshot(await this.open(source), name);
    return { projects, conversations, failed: manifest.failed, excluded: manifest.excluded.filter((item) => item.reason !== "notChosen").slice(0, 200),
      files: manifest.files.filter((entry) => !entry.r.startsWith("git:")).map(({ r, p, s, k, d }) => ({ r, p, s, k, ...(d ? { d } : {}) })) };
  }

  target() { return { home: this.#options.home, dataDir: this.#options.dataDir, workspaceRoot: this.#options.workspaceRoot }; }

  async preview({ source, snapshot, scope, options }) {
    const repository = await this.open(source);
    return preview(repository, await describeSnapshot(repository, snapshot), scope, this.target(), options);
  }

  /** Stages the restore; it is applied at the next start of the server. */
  async restore({ source, snapshot, scope, options }) {
    if (this.progress) throw backupError("busy", "A backup is running. Wait for it to finish.", 409);
    const repository = await this.open(source);
    return stage(repository, await describeSnapshot(repository, snapshot), scope, this.target(), options);
  }

  async cancel() { await cancelRestore(this.#options.dataDir); return this.status(); }
}
