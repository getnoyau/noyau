// SPDX-License-Identifier: AGPL-3.0-only
// One Google Chrome per project, with its own data folder, so that a project's agents are on its accounts.
// A window is known to be the project's by its process and that process's data folder, never by its title.
import { execFile, spawn as spawnProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

// The folder name is also what agents are refused (agent-guardrails.js).
export const PROJECT_BROWSERS_DIR = "project-browsers";
const RECORD = "noyau-browser.json";
const MIN_FREE_MB = Number(process.env.NOYAU_PROJECT_BROWSER_MIN_FREE_MB || 1536);
const STOP_WAIT_MS = 5000;
// What one browser with a few social pages open is expected to take: 220 MB idle measured, far more loaded.
const LOADED_MB = 1000;
const MAX_OPEN = 3;
const STOP_POLL_MS = 200;
// A browser just started, or just given a page, has no window yet: it is not empty for all that.
const JUST_OPENED_MS = 15_000;
const CACHE_MS = 3000;
// A window of Chrome's own making (menu strips, 1x1) is smaller than anything a person works in.
const REAL_PX = 100;
// The project of a Chrome window whose owner could not be read: nothing is done in it.
export const UNKNOWN = "?";
export const isChrome = (window) => /chrom/i.test(`${window.app} ${window.appId || ""}`);
// No blue: it is what an ordinary Chrome looks like.
const COLORS = ["#d93025", "#188038", "#e37400", "#9334e6", "#007b83", "#c2185b", "#5d4037"];
const MAC_BINARY = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// Window number and owner of every window on screen: public, needs no permission.
const MAC_OWNERS = `ObjC.import("CoreGraphics"); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0))).map((w) => [w.kCGWindowNumber, w.kCGWindowOwnerPID]))`;

const fail = (message, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Every window of one process, hidden, minimized and on other desktops included.
const MAC_ALL = `ObjC.import("CoreGraphics"); function run(argv) { return JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0))).filter((w) => w.kCGWindowOwnerPID === Number(argv[0])).map((w) => [w.kCGWindowLayer, w.kCGWindowBounds.Width, w.kCGWindowBounds.Height])); }`;
const output = (command, args) => new Promise((resolve) => {
  execFile(command, args, { timeout: 5000, maxBuffer: 4_000_000 }, (error, stdout) => resolve(error ? null : String(stdout)));
});

export function chromeBinary(platformName) {
  return platformName === "darwin" ? MAC_BINARY : platformName === "linux" ? "google-chrome" : null;
}

// Linux names a command, looked for where the system would: nothing is started to know.
export async function isChromeInstalled(binary, env = process.env) {
  if (!binary) return false;
  const places = path.isAbsolute(binary) ? [binary] : String(env.PATH || "").split(path.delimiter).filter(Boolean).map((folder) => path.join(folder, binary));
  const found = await Promise.all(places.map((place) => fs.access(place, fs.constants.X_OK).then(() => true, () => false)));
  return found.includes(true);
}

// -> Map of window id to process id, for the ids given (macOS lists them all at once).
export async function windowOwners(platformName, ids, run = output) {
  if (platformName === "darwin") {
    try { return new Map(JSON.parse(await run("osascript", ["-l", "JavaScript", "-e", MAC_OWNERS]))); } catch { return new Map(); }
  }
  const found = await Promise.all(ids.map(async (id) => [id, Number((await run("xprop", ["-id", String(id), "_NET_WM_PID"]))?.match(/=\s*(\d+)/)?.[1])]));
  return new Map(found.filter(([, pid]) => pid));
}

// -> how many windows this process has anywhere, null when that cannot be told.
export async function windowCount(platformName, pid, run = output) {
  if (platformName === "darwin") {
    try {
      return JSON.parse(await run("osascript", ["-l", "JavaScript", "-e", MAC_ALL, String(pid)])).filter(([layer, width, height]) => layer === 0 && width > REAL_PX && height > REAL_PX).length;
    } catch { return null; }
  }
  const list = await run("wmctrl", ["-lp"]);
  return list === null ? null : list.split("\n").filter((line) => Number(line.split(/\s+/)[2]) === pid).length;
}

// The data folder a Chrome command line names; helpers (--type=) are not the browser itself.
export function dataFolderOf(args) {
  if (!args || /\s--type=/.test(args)) return null;
  const found = /\s--user-data-dir=(.*?)(?=\s--|$)/.exec(args);
  return found ? found[1] : null;
}

const argbOf = (hex) => (Number.parseInt(hex.slice(1), 16) | 0xff000000) | 0;
export const colorOf = (projectId) => COLORS[[...String(projectId)].reduce((sum, char) => sum + char.codePointAt(0), 0) % COLORS.length];

export class ProjectBrowsers {
  constructor({ dataDir, platformName, listCommands, binary = chromeBinary(platformName), owners = (ids) => windowOwners(platformName, ids), countWindows = (pid) => windowCount(platformName, pid), now = Date.now, freeMemoryMb = async () => null, spawn = spawnProcess, kill = (pid, signal) => process.kill(pid, signal), env = process.env, minFreeMb = MIN_FREE_MB }) {
    Object.assign(this, { root: path.join(dataDir, PROJECT_BROWSERS_DIR), platformName, listCommands, binary, owners, countWindows, now, freeMemoryMb, spawn, kill, env, minFreeMb });
    this.known = new Set();
    this.openedAt = new Map();
    this.later = new Map();
    this.queue = Promise.resolve();
  }

  directoryOf(projectId) {
    const name = String(projectId || "");
    if (!/^[\w-]{1,80}$/.test(name)) throw fail("This project has no browser of its own.", 400);
    return path.join(this.root, name);
  }

  // Read once at start, so that has() answers without waiting.
  async load() {
    const names = await fs.readdir(this.root).catch(() => []);
    for (const name of names) if (await fs.stat(path.join(this.root, name, RECORD)).catch(() => null)) this.known.add(name);
  }

  has(projectId) { return Boolean(this.binary) && this.known.has(String(projectId || "")); }
  isInstalled() { return isChromeInstalled(this.binary, this.env); }
  get isUsed() { return Boolean(this.binary) && this.known.size > 0; }

  async create(projectId, { name = "", color = colorOf(projectId) } = {}) {
    if (!this.binary) throw fail("A browser of its own is not available on this computer yet.", 503);
    const folder = this.directoryOf(projectId);
    const label = `Noyau: ${String(name || projectId).slice(0, 40)}`;
    await fs.mkdir(path.join(folder, "Default"), { recursive: true, mode: 0o700 });
    await fs.chmod(this.root, 0o700);
    await fs.chmod(folder, 0o700);
    // Only before Chrome's first start: its own files are never rewritten afterwards.
    const preferences = { profile: { name: label }, autogenerated: { theme: { color: argbOf(color) } }, browser: { theme: { user_color2: argbOf(color), color_variant2: 3 } } };
    await fs.writeFile(path.join(folder, "Default", "Preferences"), JSON.stringify(preferences), { mode: 0o600, flag: "wx" }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    await fs.writeFile(path.join(folder, RECORD), JSON.stringify({ name: label, color }), { mode: 0o600 });
    this.known.add(String(projectId));
    return { name: label, color };
  }

  async labelOf(projectId) {
    return JSON.parse(await fs.readFile(path.join(this.directoryOf(projectId), RECORD), "utf8").catch(() => "{}")).name || `Noyau: ${projectId}`;
  }

  // -> Map of project id to the process of its browser, read from the system: a restart of Noyau finds them again.
  // Throws when the system does not say: no browser found is then not "none is running".
  async running() {
    const found = new Map();
    if (!this.isUsed) return found;
    const commands = await this.listCommands();
    if (!commands.length) throw fail("The running programs could not be read.", 503);
    for (const { pid, args } of commands) {
      const folder = dataFolderOf(args);
      if (folder && path.dirname(folder) === this.root && this.known.has(path.basename(folder))) found.set(path.basename(folder), pid);
    }
    return found;
  }

  // Sets `project` on every Chrome window: its project, "" for the person's, UNKNOWN when it cannot be told. The answer is
  // kept while the same windows are listed, never for isFresh (the proof just before acting).
  async mark(windows, { isFresh = false } = {}) {
    if (!this.isUsed) return windows;
    const ids = windows.map((window) => window.id);
    const key = [...ids].sort().join();
    let seen = !isFresh && this.seen?.key === key && this.now() - this.seen.at < CACHE_MS ? this.seen : null;
    if (!seen) {
      const running = await this.running().catch(() => null);
      const owners = running?.size ? await this.owners(ids).catch(() => new Map()) : new Map();
      seen = { key, running, owners, at: this.now() };
      this.seen = running && (!running.size || owners.size) ? seen : null;
    }
    const projectOf = new Map([...seen.running || []].map(([project, pid]) => [pid, project]));
    return windows.map((window) => {
      if (!isChrome(window)) return window;
      if (seen.running && !seen.running.size) return { ...window, project: "" };
      const pid = seen.running && seen.owners.get(window.id);
      return { ...window, project: pid ? projectOf.get(pid) || "" : UNKNOWN };
    });
  }

  record(projectId) {
    return fs.readFile(path.join(this.directoryOf(projectId), RECORD), "utf8").then((text) => JSON.parse(text)).catch(() => ({}));
  }

  // allPages: every page of the project's agents goes there, not only comments and the social sites.
  async setAllPages(projectId, allPages) {
    const record = await this.record(projectId);
    await fs.writeFile(path.join(this.directoryOf(projectId), RECORD), JSON.stringify({ ...record, allPages: allPages === true }), { mode: 0o600 });
  }

  // Opens a page in the project's browser, starting it when closed. One start at a time.
  open(projectId, url, options) {
    const step = this.queue.then(() => this.openNow(projectId, url, options));
    this.queue = step.catch(() => {});
    return step;
  }

  async openNow(projectId, url, { isNewWindow = false } = {}) {
    if (!this.has(projectId)) throw fail("This project has no browser of its own.");
    const running = await this.running();
    if (!running.has(String(projectId))) {
      // The empty ones go first; those holding pages stay, up to MAX_OPEN while memory allows.
      const kept = [];
      for (const other of running.keys()) if (!await this.close(other)) kept.push(other);
      const named = async () => (await Promise.all(kept.map(async (id) => (await this.record(id)).name || id))).join(", ");
      const free = await this.freeMemoryMb();
      const isShort = free !== null && free - LOADED_MB < this.minFreeMb;
      if (kept.length >= MAX_OPEN || (isShort && kept.length)) throw fail(`No room for another project browser: close the pages of one of these first (${await named()}).`);
      if (isShort) throw fail(`Not enough free memory to open the project's browser: ${free} MB (${this.minFreeMb + LOADED_MB} MB needed).`, 503);
    }
    const args = [`--user-data-dir=${this.directoryOf(projectId)}`, "--no-first-run", "--no-default-browser-check", "--force-renderer-accessibility", ...(isNewWindow ? ["--new-window"] : []), String(url)];
    const isStarted = await new Promise((resolve) => {
      try {
        const child = this.spawn(this.binary, args, { env: { ...this.env, DISPLAY: this.env.DISPLAY || ":0" }, detached: true, stdio: "ignore" });
        child.once("error", () => resolve(false));
        child.once("spawn", () => resolve(true));
        child.unref();
      } catch { resolve(false); }
    });
    if (!isStarted) throw fail("Google Chrome was not found on this computer.", 503);
    this.openedAt.set(String(projectId), this.now());
  }

  // Asks the browser to quit, only with no window anywhere (a hidden draft is not lost) and once its process is read again
  // with this very data folder. -> true when it is gone.
  async close(projectId) {
    const wait = (this.openedAt.get(String(projectId)) ?? -Infinity) + JUST_OPENED_MS - this.now();
    if (wait > 0) {
      // Asked again once its window had time to show, so an empty one does not stay for good.
      clearTimeout(this.later.get(String(projectId)));
      this.later.set(String(projectId), setTimeout(() => { void this.close(projectId); }, wait).unref());
      return false;
    }
    const read = () => this.running().then((running) => running.get(String(projectId)) || null);
    try {
      const pid = await read();
      if (!pid) return true;
      if (await this.countWindows(pid) !== 0 || await read() !== pid) return false;
      this.kill(pid, "SIGTERM");
      for (let waited = 0; waited < STOP_WAIT_MS; waited += STOP_POLL_MS) {
        if (await read() !== pid) return true;
        await pause(STOP_POLL_MS);
      }
    } catch { /* what cannot be read stays open */ }
    return false;
  }
}
