// SPDX-License-Identifier: AGPL-3.0-only
// Project scripts (noyau.json or settings): run by hand, when an agent's separate folder is created,
// or when the agent finishes its turn. One process per (scope, script), logs kept, port assigned on demand.
import { projectSpawn } from "./project-exec.js";
import path from "node:path";
import { portOpen } from "./agent-preview.js";
import { isApproved } from "./project-config.js";

const LOG_MAX = 12_000;
const SYNC_TIMEOUT_MS = 10 * 60_000;
// After exit, output still in the pipes is read before runToEnd returns; a daemon that keeps them open is not waited for.
const DRAIN_MS = 1000;

const scriptKey = (scope, id) => `${scope}::${id}`;
const needsPort = (script) => /\{port\}/.test(script.command) || /\{port\}/.test(script.previewUrl || "");
const fill = (value, vars) => String(value || "").replace(/\{(port|branch|worktree|project)\}/g, (_, key) => vars[key] ?? "");

// The app opens this address itself: only a web page qualifies.
export function webPreviewUrl(value) {
  try { return ["http:", "https:"].includes(new URL(value).protocol) ? value : null; } catch { return null; }
}

// A script from the versioned file that starts without a click must be approved; a local script or a click is enough.
export function canAutoRun(script, approvals) {
  return script.origin !== "file" || isApproved(approvals, `script.${script.id}`, script.command);
}

export class ProjectScriptsService {
  // gate/innerPort: like PreviewService, the public port goes through the Host check and the script listens on 127.0.0.1.
  constructor({ ports = [5400, 5499], spawnProcess = projectSpawn, isOpen = portOpen, now = () => Date.now(), readyTimeoutMs = 90_000, onEvent = () => {}, gate = null, innerPort = null } = {}) {
    Object.assign(this, { ports, spawnProcess, isOpen, now, readyTimeoutMs, onEvent, gate, innerPort });
    this.runs = new Map();
  }

  async freePort() {
    const used = new Set([...this.runs.values()].map((run) => run.port).filter(Boolean));
    for (let port = this.ports[0]; port <= this.ports[1]; port += 1) if (!used.has(port) && !(await this.isOpen(port))) return port;
    throw Object.assign(new Error("No free port available for a script."), { statusCode: 503 });
  }

  view(run) {
    if (!run) return null;
    return {
      scope: run.scope, id: run.script.id, name: run.script.name, icon: run.script.icon, command: run.command, cwd: run.cwd,
      state: run.state, port: run.port || null, previewUrl: run.previewUrl || null, autoOpenPreview: run.script.autoOpenPreview,
      trigger: run.trigger, startedAt: run.startedAt, endedAt: run.endedAt || null, exitCode: run.exitCode ?? null, log: run.log.slice(-LOG_MAX),
    };
  }

  list(scope = null) {
    return [...this.runs.values()].filter((run) => !scope || run.scope === scope).map((run) => this.view(run));
  }

  status(scope, id) { return this.view(this.runs.get(scriptKey(scope, id))); }

  /** Runs a script. vars: branch, worktree, project (replace {branch}, {worktree}, {project}). */
  async start({ scope, script, cwd, vars = {}, trigger = "manual" }) {
    const key = scriptKey(scope, script.id);
    const current = this.runs.get(key);
    if (current && ["starting", "running", "ready"].includes(current.state)) {
      if (current.cwd === cwd) return this.view(current);
      this.stop(scope, script.id);
    }
    const port = needsPort(script) ? await this.freePort() : null;
    const target = port && this.gate ? await this.innerPort() : port;
    const values = { ...vars, port: target ? String(target) : "" };
    const command = fill(script.command, values);
    const runCwd = script.cwd ? path.join(cwd, script.cwd) : cwd;
    const env = { ...process.env, ...script.env, NOYAU_SCRIPT_ID: script.id, ...(target ? { PORT: String(target) } : {}), ...(target && target !== port ? { HOST: "127.0.0.1" } : {}), ...(vars.branch ? { NOYAU_WORKTREE_BRANCH: vars.branch } : {}), ...(vars.worktree ? { NOYAU_WORKTREE_ROOT: vars.worktree } : {}) };
    const shell = process.platform === "win32" ? ["cmd.exe", ["/d", "/s", "/c", command]] : ["/bin/sh", ["-c", command]];
    const run = {
      scope, script, command, cwd: runCwd, port, trigger, state: "starting", log: "",
      previewUrl: script.previewUrl ? webPreviewUrl(fill(script.previewUrl, { ...values, port: port ? String(port) : "" })) : null, target,
      startedAt: new Date(this.now()).toISOString(),
    };
    const append = (chunk) => { run.log = (run.log + String(chunk).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")).slice(-LOG_MAX * 2); };
    if (target && target !== port) run.gate = await this.gate({ port, target });
    let child;
    try {
      child = this.spawnProcess(shell[0], shell[1], { cwd: runCwd, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      append(`${error.message}\n`);
      run.gate?.close();
      Object.assign(run, { state: "failed", exitCode: -1, endedAt: new Date(this.now()).toISOString() });
      this.runs.set(key, run);
      return this.view(run);
    }
    run.child = child;
    run.done = new Promise((resolve) => {
      const finish = (code) => {
        if (run.endedAt) return;
        run.gate?.close();
        run.exitCode = code ?? -1;
        run.endedAt = new Date(this.now()).toISOString();
        if (run.state !== "stopped") run.state = run.exitCode === 0 ? "succeeded" : "failed";
        this.onEvent({ type: "script.exit", run: this.view(run) });
        // "exit" can come before the last stdout chunk is read (seen on macOS): resolve once the streams end, briefly.
        const open = [child.stdout, child.stderr].filter((stream) => stream && stream.readableEnded === false && !stream.destroyed);
        if (!open.length) return resolve(run);
        let timer;
        const drained = Promise.all(open.map((stream) => new Promise((done) => { stream.once("end", done); stream.once("close", done); })));
        Promise.race([drained, new Promise((done) => { timer = setTimeout(done, DRAIN_MS); timer.unref?.(); })]).then(() => { clearTimeout(timer); resolve(run); });
      };
      child.on("exit", finish);
      child.on("error", (error) => { append(`${error.message}\n`); finish(-1); });
    });
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    this.runs.set(key, run);
    if (port) {
      const deadline = this.now() + this.readyTimeoutMs;
      run.ready = (async () => {
        while (run.state === "starting" && this.now() < deadline) {
          if (await this.isOpen(target)) { run.state = "ready"; this.onEvent({ type: "script.ready", run: this.view(run) }); return; }
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        if (run.state === "starting") run.state = "running";
      })();
    } else {
      run.state = "running";
    }
    this.onEvent({ type: "script.start", run: this.view(run) });
    return this.view(run);
  }

  /** Runs and waits for completion (non-async scripts when a separate folder is created). */
  async runToEnd(options, timeoutMs = SYNC_TIMEOUT_MS) {
    await this.start(options);
    const run = this.runs.get(scriptKey(options.scope, options.script.id));
    if (!run?.done) return this.view(run);
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { run.log += "\nTimed out.\n"; this.stop(options.scope, options.script.id); resolve(); }, timeoutMs); timer.unref?.(); });
    await Promise.race([run.done, timeout]);
    clearTimeout(timer);
    return this.view(run);
  }

  stop(scope, id) {
    const run = this.runs.get(scriptKey(scope, id));
    if (!run) return null;
    if (!run.endedAt && run.child?.pid) {
      run.state = "stopped";
      try { process.kill(-run.child.pid, "SIGTERM"); } catch { try { run.child.kill("SIGTERM"); } catch { /* fini */ } }
      const pid = run.child.pid;
      setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch { /* fini */ } }, 5000).unref?.();
    }
    return this.view(run);
  }

  stopScope(scope) { for (const run of [...this.runs.values()]) if (run.scope === scope) this.stop(scope, run.script.id); }

  // Forget vanished scopes (deleted agents): their processes are stopped.
  forget(keep) {
    const alive = typeof keep === "function" ? keep : (scope) => keep.has(scope);
    for (const [key, run] of [...this.runs]) if (!alive(run.scope)) { this.stop(run.scope, run.script.id); this.runs.delete(key); }
  }

  // Scripts started before the agent exists move under its id.
  rekey(from, to) {
    for (const [key, run] of [...this.runs]) {
      if (run.scope !== from) continue;
      this.runs.delete(key);
      run.scope = to;
      this.runs.set(scriptKey(to, run.script.id), run);
    }
  }

  stopAll() { for (const run of [...this.runs.values()]) this.stop(run.scope, run.script.id); }

  /**
   * Separate folder creation: runOnWorktreeCreate scripts. Non-async ones are awaited, in order,
   * and a failure stops the rest. Returns { ran, skipped, failed }.
   */
  async onWorktreeCreated({ scope, cwd, scripts = [], approvals = {}, vars = {} }) {
    const ran = []; const skipped = []; let failed = null;
    for (const script of scripts.filter((item) => item.runOnWorktreeCreate)) {
      if (!canAutoRun(script, approvals)) { skipped.push({ id: script.id, name: script.name, reason: "not-approved" }); continue; }
      if (script.async) { ran.push(await this.start({ scope, script, cwd, vars, trigger: "worktree-create" })); continue; }
      const result = await this.runToEnd({ scope, script, cwd, vars, trigger: "worktree-create" });
      ran.push(result);
      if (result?.state !== "succeeded") { failed = result; break; }
    }
    return { ran, skipped, failed };
  }

  /** End of an agent's turn: stopOnSettle stops, runOnSettle restarts (separate folder only, like T3). */
  async onSettle({ scope, cwd, scripts = [], approvals = {}, isWorktree = false, vars = {} }) {
    const stopped = []; const ran = []; const skipped = [];
    for (const script of scripts) {
      const run = this.runs.get(scriptKey(scope, script.id));
      if (script.stopOnSettle && run && !run.endedAt) {
        this.stop(scope, script.id);
        stopped.push(script.id);
      }
    }
    if (isWorktree) {
      for (const script of scripts.filter((item) => item.runOnSettle)) {
        if (!canAutoRun(script, approvals)) { skipped.push({ id: script.id, reason: "not-approved" }); continue; }
        ran.push(await this.start({ scope, script, cwd, vars, trigger: "settle" }));
      }
    }
    return { stopped, ran, skipped };
  }
}
