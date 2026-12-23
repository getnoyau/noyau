// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { npmLocation, packageVersion, readCliVersion, replaceNpmPackage, updateInPlace } from "./engine-npm.js";
import platform from "./platform/index.js";

const execFileAsync = promisify(execFile);
const CHECK_MS = 20 * 60 * 1000;
const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
const INSTALL_STAT_MS = 60 * 1000;
const LINUX_CLOCK_TICKS = 100;

const NPM_PACKAGES = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };
const ENGINE_LABELS = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };

export function compareVersions(left, right) {
  const parts = (value) => String(value).split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(left), parts(right)];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) > (b[index] || 0) ? 1 : -1;
  }
  return 0;
}

export { parseVersion } from "./engine-npm.js";

// Process start times are only known to the second (btime in /proc/stat, ps on macOS): an agent launched
// in the same second as the install must not count as running the replaced version.
const START_PRECISION_MS = 1000;
export const startedBeforeInstall = (startedMs, installedMs) => Boolean(startedMs) && startedMs + START_PRECISION_MS < installedMs;

// Process start time, from /proc/<pid>/stat (field 22, after the name in parentheses).
export function processStartMs(statText, bootSeconds, hertz = LINUX_CLOCK_TICKS) {
  const fields = String(statText).slice(String(statText).lastIndexOf(")") + 2).split(" ");
  const ticks = Number(fields[19]);
  return Number.isFinite(ticks) && bootSeconds ? (bootSeconds + ticks / hertz) * 1000 : null;
}

// Found on the engine's PATH, next to its binary first; npm.cmd only runs through the shell on Windows.
const defaultNpm = () => (process.platform === "win32" ? ["npm.cmd", { shell: true }] : ["npm", {}]);

export class EngineUpdates {
  constructor({ binaries, run = execFileAsync, fetchLatest = null, now = Date.now, npm = defaultNpm(), vendorInstall = {}, onInstalled = () => {} } = {}) {
    this.npm = npm;
    // Fixed vendor install commands ([command, args]) that can repair an engine npm does not manage.
    this.vendorInstall = vendorInstall;
    this.onInstalled = onInstalled;
    this.binaries = binaries;
    this.run = run;
    this.now = now;
    this.fetchLatest = fetchLatest || (async (engine) => {
      const name = NPM_PACKAGES[engine];
      if (!name) return null;
      const response = await fetch(`https://registry.npmjs.org/${name}/latest`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`registre npm ${response.status}`);
      return (await response.json()).version || null;
    });
    this.state = new Map(Object.keys(binaries).map((engine) => [engine, { engine, label: ENGINE_LABELS[engine], installed: null, latest: null, updating: false, error: null, checkedAt: null, stuckOn: null }]));
    this.installStats = new Map();
    this.bootSeconds = null;
  }

  engines() { return [...this.state.keys()]; }

  view(engine) {
    const state = this.state.get(engine);
    if (!state) return null;
    const { stuckOn, ...visible } = state;
    const available = Boolean(state.installed && state.latest && compareVersions(state.latest, state.installed) > 0 && state.latest !== stuckOn);
    return { ...visible, available, checkable: Boolean(NPM_PACKAGES[engine]) };
  }

  list() { return this.engines().map((engine) => this.view(engine)); }

  environment(engine) {
    return { ...process.env, PATH: [path.dirname(this.binaries[engine]), path.dirname(process.execPath), process.env.PATH].filter(Boolean).join(path.delimiter) };
  }

  async readInstalled(engine) {
    return readCliVersion(this.run, this.binaries[engine], { env: this.environment(engine) });
  }

  // Whether the CLI starts right now: an agent is never restarted onto one that does not.
  async works(engine) { return this.readInstalled(engine).then(() => true, () => false); }

  location(engine) { return npmLocation(this.binaries[engine], NPM_PACKAGES[engine]); }

  async repairable(engine) { return this.state.has(engine) && Boolean(this.vendorInstall[engine] || await this.location(engine)); }

  // Installs the version already there again; the newest one when that is unknown.
  async repair(engine) { return this.install(engine, { repair: true }); }

  async replace(engine, { repair }) {
    const binary = this.binaries[engine];
    const env = this.environment(engine);
    const location = await this.location(engine);
    if (location) {
      const version = (repair && await packageVersion(location)) || "latest";
      return replaceNpmPackage({ location, binary, version, npm: this.npm, run: this.run, env, timeout: INSTALL_TIMEOUT_MS });
    }
    const [command, args] = (repair && this.vendorInstall[engine]) || [binary, ["update"]];
    const update = () => this.run(command, args, { timeout: INSTALL_TIMEOUT_MS, env, maxBuffer: 4 * 1024 * 1024 });
    return updateInPlace({ binary, update, run: this.run, env });
  }

  async check(engine) {
    const state = this.state.get(engine);
    try {
      state.installed = await this.readInstalled(engine);
      state.latest = await this.fetchLatest(engine);
      state.error = null;
    } catch (error) {
      state.error = error.message;
    }
    state.checkedAt = new Date(this.now()).toISOString();
    return this.view(engine);
  }

  async checkAll() { await Promise.all(this.engines().map((engine) => this.check(engine))); return this.list(); }

  start() {
    void this.checkAll();
    this.timer = setInterval(() => void this.checkAll(), CHECK_MS);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }

  async install(engine, { repair = false } = {}) {
    const state = this.state.get(engine);
    if (!state) throw new Error("Unknown engine.");
    if (state.updating) throw new Error("An update is already in progress.");
    state.updating = true;
    state.error = null;
    try {
      const before = state.installed;
      state.installed = await this.replace(engine, { repair });
      this.installStats.delete(engine);
      // The engine's channel may lag behind npm: do not offer the same version endlessly.
      state.stuckOn = state.latest && compareVersions(state.latest, state.installed) > 0 ? state.latest : null;
      this.onInstalled(engine);
      return { ...this.view(engine), changed: before !== state.installed };
    } catch (error) {
      state.error = String(error.stderr || error.message).trim().slice(-500);
      throw new Error(`Could not ${repair ? "repair" : "update"} ${state.label}: ${state.error}`);
    } finally {
      state.updating = false;
    }
  }

  async installedAt(engine) {
    const cached = this.installStats.get(engine);
    if (cached && this.now() - cached.at < INSTALL_STAT_MS) return cached.value;
    const stat = await fs.stat(await fs.realpath(this.binaries[engine]));
    const value = Math.max(stat.mtimeMs, stat.ctimeMs);
    this.installStats.set(engine, { at: this.now(), value });
    return value;
  }

  // True if the agent process still runs on a version replaced since its launch.
  async outdated(engine, panePid) {
    if (!panePid || !this.state.has(engine)) return false;
    try {
      let started;
      if (platform.capabilities.procfs) {
        this.bootSeconds ??= Number((await fs.readFile("/proc/stat", "utf8")).match(/^btime (\d+)/m)?.[1]) || null;
        started = processStartMs(await fs.readFile(`/proc/${panePid}/stat`, "utf8"), this.bootSeconds);
      } else started = await platform.processStartMs(panePid);
      return startedBeforeInstall(started, await this.installedAt(engine));
    } catch {
      return false;
    }
  }
}
