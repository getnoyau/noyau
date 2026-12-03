// SPDX-License-Identifier: AGPL-3.0-only
// Processus isolés des plugins tiers (docs/plugins.md, lot 2) : un processus Node par plugin, sous le modèle de permissions,
// environnement vide, JSON-RPC sur stdio, délais par type d'appel, arrêt après inactivité, relance avec attente, coupure après 5 plantages.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOST_FILE = fileURLToPath(new URL("./plugin-host.mjs", import.meta.url));
export const TIMEOUTS = { route: 10_000, action: 10_000, view: 10_000, widget: 10_000, tool: 60_000, hook: 5_000, init: 10_000, schedule: 600_000 };
export const IDLE_MS = 10 * 60_000;
export const MAX_CRASHES = 5;

// Node 20-21 : --experimental-permission ; Node 22 et plus : --permission.
export function permissionFlag(nodeVersion = process.versions.node) {
  return Number(String(nodeVersion).split(".")[0]) >= 22 ? "--permission" : "--experimental-permission";
}

// Un drapeau par chemin : Node 20 ne découpe pas les listes séparées par des virgules.
export function hostArgs({ codeDir, memoryMb = 128, nodeVersion = process.versions.node, hostFile = HOST_FILE }) {
  return [
    permissionFlag(nodeVersion),
    `--allow-fs-read=${path.join(codeDir, "*")}`,
    `--allow-fs-read=${hostFile}`,
    `--max-old-space-size=${memoryMb}`,
    "--disable-proto=delete",
    "--no-warnings",
    hostFile,
  ];
}

const fail = (message, code) => Object.assign(new Error(message), { code });

export class PluginProcess {
  constructor({ id, version, codeDir, entry, handle, idleMs = IDLE_MS, memoryMb = 128, timeouts = TIMEOUTS, onExit = () => {}, spawnImpl = spawn }) {
    Object.assign(this, { id, version, codeDir, entry, handle, idleMs, memoryMb, timeouts, onExit, spawnImpl });
    this.child = null;
    this.ready = null;
    this.pending = new Map();
    this.calls = new Map();
    this.nextId = 1;
    this.logs = [];
    this.idleTimer = null;
    this.stopping = false;
  }

  get running() { return Boolean(this.child); }

  start() {
    if (this.ready) return this.ready;
    this.stopping = false;
    const child = this.spawnImpl(process.execPath, hostArgs({ codeDir: this.codeDir, memoryMb: this.memoryMb }), { cwd: this.codeDir, env: {}, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (line.length > 8 * 1024 * 1024) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        this.receive(message);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      for (const line of chunk.split("\n").filter(Boolean)) this.logs.push(line.slice(0, 500));
      if (this.logs.length > 50) this.logs.splice(0, this.logs.length - 50);
    });
    child.stdin.on("error", () => {});
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = null;
      clearTimeout(this.idleTimer);
      for (const [, waiter] of this.pending) waiter.reject(fail(`Le plugin ${this.id} s'est arrêté.`, "plugin-exit"));
      this.pending.clear();
      this.calls.clear();
      const crashed = !this.stopping;
      this.onExit({ code, signal, crashed, logs: this.logs.slice(-10) });
    });
    child.on("error", (error) => this.logs.push(`spawn: ${error.message}`));
    this.ready = this.request("init", { entry: this.entry, pluginId: this.id, version: this.version }, this.timeouts.init).catch((error) => { this.kill(); throw error; });
    return this.ready;
  }

  send(message) {
    try { this.child?.stdin.write(`${JSON.stringify(message)}\n`); } catch {}
  }

  request(method, params, timeoutMs) {
    if (!this.child) return Promise.reject(fail(`Le plugin ${this.id} n'est pas lancé.`, "plugin-exit"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(fail(`Le plugin ${this.id} n'a pas répondu en ${Math.round(timeoutMs / 1000)} s.`, "plugin-timeout"));
        // Un plugin bloqué (boucle infinie) ne rend plus la main : on l'arrête, il sera relancé au prochain appel.
        this.kill(true);
      }, timeoutMs);
      this.pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      this.send({ id, method, params });
    });
  }

  async receive(message) {
    if (typeof message.id === "number") {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(fail(message.error.message || "Erreur du plugin.", message.error.code || "plugin-error"));
      else waiter.resolve(message.result);
      return;
    }
    // Requête du plugin : rattachée à un appel en cours, sinon refusée (le plugin n'agit que pendant qu'on l'appelle).
    if (typeof message.id !== "string" || typeof message.method !== "string") return;
    const context = this.calls.get(message.params?.call);
    if (!context) return this.send({ id: message.id, error: { message: "Aucun appel en cours.", code: "no-call" } });
    try {
      const { call: _call, ...params } = message.params || {};
      const result = await this.handle(message.method, params, context);
      this.send({ id: message.id, result: result === undefined ? null : result });
    } catch (error) {
      this.send({ id: message.id, error: { message: error.message || String(error), code: error.code || null } });
    }
  }

  async invoke(kind, name, input, context) {
    await this.start();
    clearTimeout(this.idleTimer);
    const call = crypto.randomUUID();
    this.calls.set(call, context);
    try {
      return await this.request("invoke", { call, kind, name, input: { ...input, context: { pluginId: this.id, version: this.version, profileId: context.profileId, admin: context.admin, settings: context.settings, device: context.device || null } } }, this.timeouts[kind] || 10_000);
    } finally {
      this.calls.delete(call);
      if (!this.pending.size && this.child) this.idleTimer = setTimeout(() => this.stop(), this.idleMs);
    }
  }

  kill(crash = false) {
    if (!this.child) return;
    this.stopping = !crash;
    try { this.child.kill("SIGKILL"); } catch {}
  }

  stop() { this.kill(false); }
}

// Un processus par plugin, avec suivi des plantages : attente croissante avant relance, coupure du plugin au 5e.
export class PluginRuntime {
  constructor({ handle, onDisable = async () => {}, now = () => Date.now(), maxCrashes = MAX_CRASHES, idleMs = IDLE_MS, timeouts = TIMEOUTS, spawnImpl } = {}) {
    Object.assign(this, { handle, onDisable, now, maxCrashes, idleMs, timeouts, spawnImpl });
    this.processes = new Map();
    this.health = new Map();
  }

  status(id) {
    const health = this.health.get(id) || { crashes: 0, retryAt: 0 };
    const proc = this.processes.get(id);
    return { running: Boolean(proc?.running), crashes: health.crashes, retryAt: health.retryAt || null, logs: proc?.logs.slice(-20) || [] };
  }

  process(plugin) {
    const current = this.processes.get(plugin.id);
    if (current && current.version === plugin.version && current.codeDir === plugin.codeDir) return current;
    current?.stop();
    const proc = new PluginProcess({
      id: plugin.id, version: plugin.version, codeDir: plugin.codeDir, entry: plugin.entry, idleMs: this.idleMs, timeouts: this.timeouts, spawnImpl: this.spawnImpl,
      handle: (method, params, context) => this.handle(method, params, context),
      onExit: ({ crashed }) => { if (crashed) this.crashed(plugin.id); },
    });
    this.processes.set(plugin.id, proc);
    return proc;
  }

  crashed(id) {
    const health = this.health.get(id) || { crashes: 0, retryAt: 0 };
    health.crashes += 1;
    health.retryAt = this.now() + Math.min(60_000, 1000 * 2 ** (health.crashes - 1));
    this.health.set(id, health);
    if (health.crashes >= this.maxCrashes) Promise.resolve(this.onDisable(id)).catch(() => {});
  }

  async invoke(plugin, kind, name, input, context) {
    const health = this.health.get(plugin.id);
    if (health?.crashes >= this.maxCrashes) throw fail(`Le plugin ${plugin.id} a planté ${health.crashes} fois et a été coupé.`, "plugin-disabled");
    if (health?.retryAt > this.now()) throw fail(`Le plugin ${plugin.id} redémarre, réessayez dans un instant.`, "plugin-backoff");
    const result = await this.process(plugin).invoke(kind, name, input, context);
    if (health) health.crashes = Math.max(0, health.crashes - 1);
    return result;
  }

  async describe(plugin) {
    const proc = this.process(plugin);
    return proc.start();
  }

  reset(id) { this.health.delete(id); }

  stop(id) {
    this.processes.get(id)?.stop();
    this.processes.delete(id);
  }

  stopAll() {
    for (const id of [...this.processes.keys()]) this.stop(id);
  }
}
