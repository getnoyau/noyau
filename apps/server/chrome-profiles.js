// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import platform from "./platform/index.js";
import net from "node:net";
import { heavySpawn } from "./heavy-process.js";

const THROTTLE_MS = 2 * 60 * 1000;
// Official address of the Claude extension: it restarts its connection then closes the tab, with no click on the icon.
const RECONNECT_URL = "https://clau.de/chrome/reconnect";
const BRIDGE_DIR = path.join(os.tmpdir(), `claude-mcp-browser-bridge-${os.userInfo().username}`);
// The claude.ai relay announces the browser about ten seconds after the local native host.
const BRIDGE_GRACE_MS = 12_000;

// Live native hosts of the extension (one socket per connected profile).
export async function bridgeSockets(directory = BRIDGE_DIR) {
  const names = (await fs.readdir(directory).catch(() => [])).filter((name) => name.endsWith(".sock"));
  const alive = await Promise.all(names.map((name) => new Promise((resolve) => {
    const socket = net.connect(path.join(directory, name));
    const done = (ok) => { socket.destroy(); resolve(ok ? name : null); };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(1500, () => done(false));
  })));
  return alive.filter(Boolean);
}

// Where Chrome keeps its profiles and how it is started. macOS: through open, so that Chrome is its own program for the
// system (its permissions are not those of Noyau); a running Chrome takes the arguments over.
export function chromeInstall(platformName = platform.name, home = os.homedir()) {
  if (platformName === "darwin") return { localState: path.join(home, "Library", "Application Support", "Google", "Chrome", "Local State"), binary: "/usr/bin/open", launchArgs: ["-n", "-a", "Google Chrome", "--args"] };
  return { localState: path.join(home, ".config", "google-chrome", "Local State"), binary: "google-chrome", launchArgs: [] };
}

// Claude in Chrome only sees browsers whose extension is connected to the same claude.ai account:
// so each Noyau Claude account uses the Chrome profile connected to the same address.
export class ChromeProfiles {
  constructor({ install = chromeInstall(), localState = install.localState, binary = install.binary, launchArgs = install.launchArgs, spawn = heavySpawn("user-browser"), env = process.env, now = Date.now, sockets = bridgeSockets, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), graceMs = BRIDGE_GRACE_MS } = {}) {
    Object.assign(this, { localState, binary, launchArgs, spawn, env, now, sockets, sleep, graceMs });
    this.opened = new Map();
  }

  async profiles() {
    const state = JSON.parse(await fs.readFile(this.localState, "utf8").catch(() => "{}"));
    return Object.entries(state?.profile?.info_cache || {}).map(([directory, info]) => ({ directory, name: String(info?.name || directory), email: String(info?.user_name || "").trim().toLowerCase() }));
  }

  async profileFor(email) {
    const wanted = String(email || "").trim().toLowerCase();
    if (!wanted) return null;
    return (await this.profiles()).find((profile) => profile.email === wanted) || null;
  }

  // Opens the right profile directly (no picker) on the reconnect address: the extension connects by itself.
  async ensure(email, { force = false, reconnect = false } = {}) {
    const profile = await this.profileFor(email);
    if (!profile) return { ok: false, email: email || null, profile: null, reason: email ? `No Chrome profile is signed in as ${email}.` : "Unknown email address for the Claude account." };
    const last = this.opened.get(profile.directory);
    if (!force && last !== undefined && this.now() - last < THROTTLE_MS) return { ok: true, email, profile, launched: false };
    this.opened.set(profile.directory, this.now());
    const launched = await this.launch(profile, reconnect ? RECONNECT_URL : "--no-startup-window");
    return launched ? { ok: true, email, profile, launched: true } : { ok: false, email, profile, reason: "Chrome was not found on this computer." };
  }

  launch(profile, ...targets) {
    const env = { ...this.env, DISPLAY: this.env.DISPLAY || ":0" };
    return new Promise((resolve) => {
      // Accessibility on: page text for screen control. It applies when Chrome starts here, not to one already running.
      try {
        const child = this.spawn(this.binary, [...this.launchArgs, "--force-renderer-accessibility", ...(profile ? [`--profile-directory=${profile.directory}`] : []), ...targets], { env, detached: true, stdio: "ignore" });
        child.once?.("error", () => resolve(false));
        // open starts whatever it is asked and only its exit says that there is no such application.
        if (this.launchArgs.length && child.once) child.once("exit", (code) => resolve(code === 0));
        else child.once?.("spawn", () => resolve(true));
        child.unref?.();
        if (!child.once) resolve(true);
      } catch { resolve(false); }
    });
  }

  // A page in the profile already signed in to that address (its Google account included): url is checked by the caller.
  // A window beside the page of the person: without such a profile, in the one Chrome last used, where that page is.
  async openPage(email, url, { isNewWindow = false } = {}) {
    const profile = await this.profileFor(email);
    if (!profile && !isNewWindow) throw Object.assign(new Error("No Chrome profile is signed in to this agent's account. Ask the user to open the page."), { statusCode: 409 });
    if (!await this.launch(profile, ...(isNewWindow ? ["--new-window"] : []), url)) throw Object.assign(new Error("Chrome was not found on this computer."), { statusCode: 503 });
  }

  // Waits for a live native host, plus the announcement delay to the claude.ai relay; retries the reconnection once halfway.
  async waitConnected(email, { before = [], timeoutMs = 45_000, stepMs = 1500 } = {}) {
    const start = this.now();
    let retried = false;
    while (this.now() - start < timeoutMs) {
      const sockets = await this.sockets();
      const fresh = sockets.filter((name) => !before.includes(name));
      if (fresh.length) { await this.sleep(this.graceMs); return { connected: true, sockets, waitedMs: this.now() - start }; }
      if (sockets.length && this.now() - start >= 6000) { await this.sleep(2000); return { connected: true, sockets, waitedMs: this.now() - start }; }
      if (!retried && this.now() - start >= timeoutMs / 2) { retried = true; await this.ensure(email, { force: true, reconnect: true }); }
      await this.sleep(stepMs);
    }
    return { connected: false, sockets: [], waitedMs: this.now() - start };
  }
}

// Account address read from its Claude Code configuration: never the tokens.
export async function claudeAccountEmail(configDirectory) {
  const file = configDirectory ? path.join(configDirectory, ".claude.json") : path.join(os.homedir(), ".claude.json");
  const config = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
  const email = config?.oauthAccount?.emailAddress;
  return typeof email === "string" && email.includes("@") ? email.trim().toLowerCase() : null;
}

const LOCK_IDLE_MS = 20 * 60 * 1000;
const MIN_FREE_MB = Number(process.env.NOYAU_CHROME_MIN_FREE_MB || 3072);
const MAX_RENDERERS = Number(process.env.NOYAU_CHROME_MAX_RENDERERS || 30);

async function availableMemoryMb(file = platform.capabilities.procfs ? "/proc/meminfo" : null) {
  if (!file) return platform.memoryInfo().then((info) => info ? Math.round(info.availableKb / 1024) : null, () => null);
  const text = await fs.readFile(file, "utf8").catch(() => "");
  const kb = Number(text.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
  return Number.isFinite(kb) ? Math.round(kb / 1024) : null;
}

// Open tabs approximated by Chrome renderer processes: each tab holds at least one.
async function chromeRenderers(proc = platform.procRoot) {
  let count = 0;
  // macOS: "Google Chrome Helper (Renderer) … --type=renderer", read with a single ps.
  if (!proc) return (await platform.listCommands().catch(() => [])).filter(({ args }) => /Google Chrome|chrome/i.test(args) && args.includes("--type=renderer") && !args.includes("--extension-process")).length;
  for (const entry of await fs.readdir(proc).catch(() => [])) {
    if (!/^\d+$/.test(entry)) continue;
    const args = await fs.readFile(path.join(proc, entry, "cmdline"), "utf8").catch(() => "");
    if (args.startsWith("/opt/google/chrome/chrome\0") && args.includes("--type=renderer\0") && !args.includes("--extension-process")) count += 1;
  }
  return count;
}

// Only one agent drives Chrome at a time: several automated browsers together quickly exhaust the machine's memory.
export class ChromeLock {
  constructor({ memory = availableMemoryMb, renderers = chromeRenderers, alive = () => true, now = Date.now, idleMs = LOCK_IDLE_MS, isScreenTaken = () => false, minFreeMb = MIN_FREE_MB, maxRenderers = MAX_RENDERERS } = {}) {
    Object.assign(this, { memory, renderers, alive, now, idleMs, isScreenTaken, minFreeMb, maxRenderers });
    this.holder = null;
    this.queue = [];
  }

  expire() {
    if (this.holder && (this.now() - this.holder.seenAt > this.idleMs || !this.alive(this.holder.id))) this.holder = null;
    this.queue = this.queue.filter((entry) => this.alive(entry.id) && this.now() - entry.seenAt <= this.idleMs);
  }

  status(id) {
    this.expire();
    const position = this.queue.findIndex((entry) => entry.id === id);
    return { holder: this.holder?.id || null, held: this.holder?.id === id, position: position < 0 ? null : position + 1, waiting: this.queue.length };
  }

  async acquire(id) {
    this.expire();
    if (this.holder?.id === id) { this.holder.seenAt = this.now(); return { granted: true, renewed: true }; }
    let entry = this.queue.find((item) => item.id === id);
    if (!entry) { entry = { id, seenAt: this.now() }; this.queue.push(entry); }
    entry.seenAt = this.now();
    const position = this.queue.indexOf(entry) + 1;
    if (this.holder) return { granted: false, position, reason: "Another agent is using Chrome." };
    if (position > 1) return { granted: false, position, reason: "Un autre agent attend avant toi." };
    // Screen control moves the same mouse: Chrome waits until the agent using the screen is done.
    if (this.isScreenTaken(id)) return { granted: false, position, reason: "Another agent is controlling this computer's screen." };
    const [free, tabs] = await Promise.all([this.memory(), this.renderers()]);
    if (free !== null && free < this.minFreeMb) return { granted: false, position, reason: `Not enough free memory: ${free} MB (minimum ${this.minFreeMb} MB).` };
    if (tabs > this.maxRenderers) return { granted: false, position, reason: `Trop d'onglets Chrome ouverts : ${tabs} (maximum ${this.maxRenderers}).` };
    this.queue.shift();
    this.holder = { id, since: this.now(), seenAt: this.now() };
    return { granted: true, free, tabs };
  }

  release(id) {
    this.expire();
    const held = this.holder?.id === id;
    if (held) this.holder = null;
    this.queue = this.queue.filter((entry) => entry.id !== id);
    return { released: held };
  }
}
