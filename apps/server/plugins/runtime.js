// SPDX-License-Identifier: AGPL-3.0-only
// Isolated worker pool for third-party plugins: Node permission model, empty env, stdio JSON-RPC,
// per-call timeouts, idle shutdown, exponential crash backoff and auto-disable after 5 crashes.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST_FILE = fileURLToPath(new URL("./host.mjs", import.meta.url));
const TIMEOUTS = { route: 10_000, action: 10_000, view: 10_000, widget: 10_000, tool: 60_000, hook: 5_000, init: 10_000, schedule: 600_000 };
const IDLE_MS = 10 * 60_000;
const MAX_CRASHES = 5;
const MAX_LOG_LINE_CHARS = 64 * 1024;

// Node 20-21 uses --experimental-permission; Node 22+ uses --permission.
export function permissionFlag(nodeVersion = process.versions.node) {
  return Number(String(nodeVersion).split(".")[0]) >= 22 ? "--permission" : "--experimental-permission";
}

// On macOS /var and /tmp link to /private/...: grant both spellings, the host and Node's loader each use one.
const realPath = (file) => { try { return fs.realpathSync.native(file); } catch { return file; } };

// Separate flag per path because Node 20 does not split comma-separated allow lists.
export function hostArgs({ codeDir: rawCodeDir, memoryMb = 128, nodeVersion = process.versions.node, hostFile: rawHostFile = HOST_FILE }) {
  const reads = [...new Set([path.join(rawCodeDir, "*"), path.join(realPath(rawCodeDir), "*"), rawHostFile, realPath(rawHostFile)])];
  return [
    permissionFlag(nodeVersion),
    ...reads.map((file) => `--allow-fs-read=${file}`),
    `--max-old-space-size=${memoryMb}`,
    "--disable-proto=delete",
    "--no-warnings",
    rawHostFile,
  ];
}

const fail = (message, code) => Object.assign(new Error(message), { code });

class PluginProcess {
  constructor({ id, version, codeDir, entry, handle, idleMs = IDLE_MS, memoryMb = 128, timeouts = TIMEOUTS, onExit = () => {}, spawnImpl = spawn }) {
    // Resolved once: Node's permission model refuses a plugin loaded through a linked path (macOS /var, /tmp).
    Object.assign(this, { id, version, codeDir: realPath(codeDir), entry: entry && realPath(entry), handle, idleMs, memoryMb, timeouts, onExit, spawnImpl });
    this.child = null;
    this.ready = null;
    this.pending = new Map();
    this.calls = new Map();
    this.clocks = new Map();
    this.nextId = 1;
    this.logs = [];
    this.logTail = "";
    this.secrets = new Set();
    this.idleTimer = null;
    this.stopping = false;
  }

  get running() { return Boolean(this.child); }

  log(lines) {
    for (const line of lines.filter(Boolean)) this.logs.push(this.mask(line).slice(0, 500));
    if (this.logs.length > 50) this.logs.splice(0, this.logs.length - 50);
  }

  // A vault value handed to the plugin never shows in its logs, which administrators read.
  hide(value) {
    for (const form of [value, value.trim(), JSON.stringify(value).slice(1, -1), encodeURIComponent(value), Buffer.from(value).toString("base64"), ...value.split("\n").filter((line) => line.length >= 8)]) if (form) this.secrets.add(form);
    this.logs = this.logs.map((line) => this.mask(line));
  }

  mask(line) {
    let out = line;
    for (const secret of this.secrets) out = out.replaceAll(secret, "[secret]");
    return out;
  }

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
    this.logTail = "";
    child.stderr.on("data", (chunk) => {
      // Whole lines only: a secret cut between two chunks would escape the masking.
      const lines = `${this.logTail}${chunk}`.split("\n");
      this.logTail = lines.pop().slice(0, MAX_LOG_LINE_CHARS);
      this.log(lines);
    });
    child.stdin.on("error", () => {});
    child.on("exit", (code, signal) => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = null;
      clearTimeout(this.idleTimer);
      for (const [, waiter] of this.pending) waiter.reject(fail(`Plugin ${this.id} stopped.`, "plugin-exit"));
      this.pending.clear();
      this.calls.clear();
      const crashed = !this.stopping;
      this.log([this.logTail]);
      this.logTail = "";
      this.onExit({ code, signal, crashed, logs: this.logs.slice(-10) });
    });
    child.on("error", (error) => this.logs.push(`spawn: ${error.message}`));
    this.ready = this.request("init", { entry: this.entry, pluginId: this.id, version: this.version }, this.timeouts.init).catch((error) => { this.kill(); throw error; });
    return this.ready;
  }

  send(message) {
    try { this.child?.stdin.write(`${JSON.stringify(message)}\n`); } catch {}
  }

  // The time limit of a call stops while Noyau itself sends a device file for it (ctx.fetch with a file, 5 min at most each).
  request(method, params, timeoutMs) {
    if (!this.child) return Promise.reject(fail(`Plugin ${this.id} is not running.`, "plugin-exit"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let timer;
      let left = timeoutMs;
      let since = 0;
      let holds = 0;
      const expire = () => {
        this.pending.delete(id);
        reject(fail(`Plugin ${this.id} did not respond within ${Math.round(timeoutMs / 1000)} s.`, "plugin-timeout"));
        // Kill hung plugin processes immediately; the next call will respawn cleanly.
        this.kill(true);
      };
      const run = () => { since = Date.now(); timer = setTimeout(expire, left); };
      const settle = (done) => (value) => { clearTimeout(timer); this.clocks.delete(params.call); done(value); };
      if (params.call) {
        this.clocks.set(params.call, {
          hold: () => { holds += 1; if (holds === 1) { clearTimeout(timer); left = Math.max(0, left - (Date.now() - since)); } },
          release: () => { holds -= 1; if (holds === 0 && this.pending.has(id)) run(); },
        });
      }
      run();
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      this.send({ id, method, params });
    });
  }

  async receive(message) {
    if (typeof message.id === "number") {
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(fail(message.error.message || "Plugin error.", message.error.code || "plugin-error"));
      else waiter.resolve(message.result);
      return;
    }
    // Reject host calls from the plugin unless tied to an active server invocation.
    if (typeof message.id !== "string" || typeof message.method !== "string") return;
    const context = this.calls.get(message.params?.call);
    if (!context) return this.send({ id: message.id, error: { message: "No active call.", code: "no-call" } });
    const { call, ...params } = message.params;
    const clock = message.method === "fetch" && params.file ? this.clocks.get(call) : null;
    clock?.hold();
    try {
      const result = await this.handle(message.method, params, context);
      this.send({ id: message.id, result: result === undefined ? null : result });
    } catch (error) {
      this.send({ id: message.id, error: { message: error.message || String(error), code: error.code || null } });
    } finally {
      clock?.release();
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

// One worker process per active plugin with crash backoff and 5-crash cutoff.
export class PluginRuntime {
  constructor({ handle, onDisable = async () => {}, now = () => Date.now(), maxCrashes = MAX_CRASHES, idleMs = IDLE_MS, timeouts = TIMEOUTS, spawnImpl } = {}) {
    Object.assign(this, { handle, onDisable, now, maxCrashes, idleMs, timeouts, spawnImpl });
    this.processes = new Map();
    this.health = new Map();
  }

  status(id) {
    const health = this.health.get(id) || { crashes: 0, retryAt: 0 };
    const proc = this.processes.get(id);
    return { running: Boolean(proc?.running), crashes: health.crashes, retryAt: health.retryAt || null, logs: proc?.logs.length ? proc.logs.slice(-20) : health.lastCrashLogs || [] };
  }

  process(plugin) {
    const current = this.processes.get(plugin.id);
    if (current && current.version === plugin.version && current.codeDir === realPath(plugin.codeDir)) return current;
    current?.stop();
    const proc = new PluginProcess({
      id: plugin.id, version: plugin.version, codeDir: plugin.codeDir, entry: plugin.entry, idleMs: this.idleMs, timeouts: this.timeouts, spawnImpl: this.spawnImpl,
      handle: (method, params, context) => this.handle(method, params, context),
      onExit: ({ crashed, code, signal, logs }) => {
        if (crashed) this.crashed(plugin.id, [...logs, `Worker exited (${signal || code || "unknown"})`]);
      },
    });
    this.processes.set(plugin.id, proc);
    return proc;
  }

  crashed(id, logs) {
    const health = this.health.get(id) || { crashes: 0, retryAt: 0 };
    health.crashes += 1;
    health.lastCrashLogs = logs;
    health.retryAt = this.now() + Math.min(60_000, 1000 * 2 ** (health.crashes - 1));
    this.health.set(id, health);
    if (health.crashes >= this.maxCrashes) Promise.resolve(this.onDisable(id)).catch(() => {});
  }

  async invoke(plugin, kind, name, input, context) {
    const health = this.health.get(plugin.id);
    if (health?.crashes >= this.maxCrashes) throw fail(`Plugin ${plugin.id} crashed ${health.crashes} times and was disabled.`, "plugin-disabled");
    if (health?.retryAt > this.now()) throw fail(`Plugin ${plugin.id} is restarting, try again shortly.`, "plugin-backoff");
    const result = await this.process(plugin).invoke(kind, name, input, context);
    if (health) health.crashes = Math.max(0, health.crashes - 1);
    return result;
  }

  // Masks this value in the plugin's logs, before it is handed over.
  hide(plugin, value) { this.process(plugin).hide(value); }

  async describe(plugin) {
    const proc = this.process(plugin);
    return proc.start();
  }

  reset(id) { this.health.delete(id); }

  isBusy(id) { return Boolean(this.processes.get(id)?.calls.size); }

  stop(id) {
    this.processes.get(id)?.stop();
    this.processes.delete(id);
  }

  stopAll() {
    for (const id of [...this.processes.keys()]) this.stop(id);
  }
}
