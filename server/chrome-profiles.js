// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import platform from "./platform/index.js";
import net from "node:net";
import { spawn as spawnProcess } from "node:child_process";

const THROTTLE_MS = 2 * 60 * 1000;
// Adresse officielle de l'extension Claude: elle relance sa connexion puis ferme l'onglet, sans clic sur l'icône.
export const RECONNECT_URL = "https://clau.de/chrome/reconnect";
const BRIDGE_DIR = path.join(os.tmpdir(), `claude-mcp-browser-bridge-${os.userInfo().username}`);
// Le relais claude.ai annonce le navigateur une dizaine de secondes après l'hôte natif local.
const BRIDGE_GRACE_MS = 12_000;

// Hôtes natifs vivants de l'extension (un socket par profil connecté).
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

// Claude in Chrome ne voit que les navigateurs dont l'extension est connectée au même compte claude.ai:
// chaque compte Claude de Noyau utilise donc le profil Chrome connecté à la même adresse.
export class ChromeProfiles {
  constructor({ localState = path.join(os.homedir(), ".config", "google-chrome", "Local State"), binary = "google-chrome", spawn = spawnProcess, env = process.env, now = Date.now, sockets = bridgeSockets, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), graceMs = BRIDGE_GRACE_MS } = {}) {
    Object.assign(this, { localState, binary, spawn, env, now, sockets, sleep, graceMs });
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

  // Ouvre le bon profil directement (pas de sélecteur) sur l'adresse de reconnexion: l'extension se connecte seule.
  async ensure(email, { force = false, reconnect = false } = {}) {
    const profile = await this.profileFor(email);
    if (!profile) return { ok: false, email: email || null, profile: null, reason: email ? `Aucun profil Chrome connecté à ${email}.` : "Adresse du compte Claude inconnue." };
    const last = this.opened.get(profile.directory);
    if (!force && last !== undefined && this.now() - last < THROTTLE_MS) return { ok: true, email, profile, launched: false };
    this.opened.set(profile.directory, this.now());
    const env = { ...this.env, DISPLAY: this.env.DISPLAY || ":0" };
    const launched = await new Promise((resolve) => {
      try {
        const child = this.spawn(this.binary, [`--profile-directory=${profile.directory}`, reconnect ? RECONNECT_URL : "--no-startup-window"], { env, detached: true, stdio: "ignore" });
        child.once?.("error", () => resolve(false));
        child.once?.("spawn", () => resolve(true));
        child.unref?.();
        if (!child.once) resolve(true);
      } catch { resolve(false); }
    });
    return launched ? { ok: true, email, profile, launched: true } : { ok: false, email, profile, reason: "Chrome introuvable sur ce PC." };
  }

  // Attend un hôte natif vivant, plus le délai d'annonce au relais claude.ai; relance la reconnexion une fois à mi-parcours.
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

// Adresse du compte lue dans sa configuration Claude Code: jamais les jetons.
export async function claudeAccountEmail(configDirectory) {
  const file = configDirectory ? path.join(configDirectory, ".claude.json") : path.join(os.homedir(), ".claude.json");
  const config = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
  const email = config?.oauthAccount?.emailAddress;
  return typeof email === "string" && email.includes("@") ? email.trim().toLowerCase() : null;
}

const LOCK_IDLE_MS = 20 * 60 * 1000;
const MIN_FREE_MB = Number(process.env.NOYAU_CHROME_MIN_FREE_MB || 3072);
const MAX_RENDERERS = Number(process.env.NOYAU_CHROME_MAX_RENDERERS || 30);

export async function availableMemoryMb(file = platform.capabilities.procfs ? "/proc/meminfo" : null) {
  if (!file) return platform.memoryInfo().then((info) => info ? Math.round(info.availableKb / 1024) : null, () => null);
  const text = await fs.readFile(file, "utf8").catch(() => "");
  const kb = Number(text.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
  return Number.isFinite(kb) ? Math.round(kb / 1024) : null;
}

// Onglets ouverts approximés par les processus de rendu Chrome: chaque onglet en tient au moins un.
export async function chromeRenderers(proc = platform.procRoot) {
  let count = 0;
  // macOS : « Google Chrome Helper (Renderer) … --type=renderer », lu en un seul ps.
  if (!proc) return (await platform.listCommands().catch(() => [])).filter(({ args }) => /Google Chrome|chrome/i.test(args) && args.includes("--type=renderer") && !args.includes("--extension-process")).length;
  for (const entry of await fs.readdir(proc).catch(() => [])) {
    if (!/^\d+$/.test(entry)) continue;
    const args = await fs.readFile(path.join(proc, entry, "cmdline"), "utf8").catch(() => "");
    if (args.startsWith("/opt/google/chrome/chrome\0") && args.includes("--type=renderer\0") && !args.includes("--extension-process")) count += 1;
  }
  return count;
}

// Un seul agent pilote Chrome à la fois: plusieurs navigateurs automatisés ensemble saturent vite la mémoire de la machine.
export class ChromeLock {
  constructor({ memory = availableMemoryMb, renderers = chromeRenderers, alive = () => true, now = Date.now, idleMs = LOCK_IDLE_MS, minFreeMb = MIN_FREE_MB, maxRenderers = MAX_RENDERERS } = {}) {
    Object.assign(this, { memory, renderers, alive, now, idleMs, minFreeMb, maxRenderers });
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
    if (this.holder) return { granted: false, position, reason: "Chrome est utilisé par un autre agent." };
    if (position > 1) return { granted: false, position, reason: "Un autre agent attend avant toi." };
    const [free, tabs] = await Promise.all([this.memory(), this.renderers()]);
    if (free !== null && free < this.minFreeMb) return { granted: false, position, reason: `Mémoire libre insuffisante : ${free} Mo (minimum ${this.minFreeMb} Mo).` };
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
