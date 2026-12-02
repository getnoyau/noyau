// SPDX-License-Identifier: AGPL-3.0-only
// Scripts de projet (noyau.json ou réglages) : lancés à la main, à la création du dossier séparé d'un agent,
// ou quand l'agent a fini son tour. Un processus par (portée, script), logs gardés, port attribué à la demande.
import { spawn } from "node:child_process";
import { projectSpawn } from "./project-exec.js";
import path from "node:path";
import { portOpen } from "./agent-preview.js";
import { isApproved } from "./project-config.js";

const LOG_MAX = 12_000;
export const SYNC_TIMEOUT_MS = 10 * 60_000;

export const scriptKey = (scope, id) => `${scope}::${id}`;
const needsPort = (script) => /\{port\}/.test(script.command) || /\{port\}/.test(script.previewUrl || "");
const fill = (value, vars) => String(value || "").replace(/\{(port|branch|worktree|project)\}/g, (_, key) => vars[key] ?? "");

// Un script venu du fichier versionné qui part sans clic doit être approuvé ; un script local ou un clic suffit.
export function canAutoRun(script, approvals) {
  return script.origin !== "file" || isApproved(approvals, `script.${script.id}`, script.command);
}

export class ProjectScriptsService {
  // gate/innerPort : comme PreviewService, le port public passe par le contrôle de Host et le script écoute sur 127.0.0.1.
  constructor({ ports = [5400, 5499], spawnProcess = projectSpawn, isOpen = portOpen, now = () => Date.now(), readyTimeoutMs = 90_000, onEvent = () => {}, gate = null, innerPort = null } = {}) {
    Object.assign(this, { ports, spawnProcess, isOpen, now, readyTimeoutMs, onEvent, gate, innerPort });
    this.runs = new Map();
  }

  async freePort() {
    const used = new Set([...this.runs.values()].map((run) => run.port).filter(Boolean));
    for (let port = this.ports[0]; port <= this.ports[1]; port += 1) if (!used.has(port) && !(await this.isOpen(port))) return port;
    throw Object.assign(new Error("Plus aucun port libre pour un script."), { statusCode: 503 });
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

  /** Lance un script. vars : branch, worktree, project (remplacent {branch}, {worktree}, {project}). */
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
      previewUrl: script.previewUrl ? fill(script.previewUrl, { ...values, port: port ? String(port) : "" }) : null, target,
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
        resolve(run);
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

  /** Lance et attend la fin (scripts non asynchrones à la création d'un dossier séparé). */
  async runToEnd(options, timeoutMs = SYNC_TIMEOUT_MS) {
    await this.start(options);
    const run = this.runs.get(scriptKey(options.scope, options.script.id));
    if (!run?.done) return this.view(run);
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { run.log += "\nDélai dépassé.\n"; this.stop(options.scope, options.script.id); resolve(); }, timeoutMs); timer.unref?.(); });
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

  // Oublie les portées disparues (agents supprimés) : leurs processus sont arrêtés.
  forget(keep) {
    const alive = typeof keep === "function" ? keep : (scope) => keep.has(scope);
    for (const [key, run] of [...this.runs]) if (!alive(run.scope)) { this.stop(run.scope, run.script.id); this.runs.delete(key); }
  }

  // Les scripts lancés avant que l'agent existe passent sous son identifiant.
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
   * Création du dossier séparé : scripts runOnWorktreeCreate. Les non asynchrones sont attendus, dans l'ordre,
   * et un échec arrête la suite. Retour : { ran, skipped, failed }.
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

  /** Fin de tour d'un agent : stopOnSettle arrête, runOnSettle relance (dossier séparé seulement, comme T3). */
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
