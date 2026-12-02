// SPDX-License-Identifier: AGPL-3.0-only
// Aperçu en direct: le serveur de dev du projet, lancé dans le dossier de l'agent (son worktree).
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { spawn, execFile } from "node:child_process";
import { projectExecFile, projectSpawn } from "./project-exec.js";
import { promisify } from "node:util";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const LOG_MAX = 6000;

// Choisit la commande de dev et la façon de lui imposer port et hôte.
export function previewCommand(pkg, port, bind = "0.0.0.0") {
  const scripts = pkg?.scripts || {};
  const name = ["dev", "start", "serve", "preview"].find((key) => scripts[key]);
  if (!name) return null;
  const script = scripts[name];
  const env = { PORT: String(port), HOST: bind, BROWSER: "none" };
  let extra = [];
  if (/\bvite\b/.test(script)) extra = ["--host", bind, "--port", String(port), "--strictPort"];
  else if (/\bnext\b/.test(script)) extra = ["-H", bind, "-p", String(port)];
  else if (/\bastro\b/.test(script)) extra = ["--host", bind, "--port", String(port)];
  return { script: name, args: ["run", name, ...(extra.length ? ["--", ...extra] : [])], env };
}

export function portOpen(port, host = "127.0.0.1", timeout = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (value) => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeout, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function exists(file) { return fs.access(file).then(() => true, () => false); }

export class PreviewService {
  // gate({ port, target }) : passerelle qui vérifie Host sur le port public et relaie vers 127.0.0.1:target (voir host-guard.js).
  constructor({ ports = [5310, 5399], spawnProcess = projectSpawn, isOpen = portOpen, now = () => Date.now(), startTimeoutMs = 90_000, gate = null, innerPort = null } = {}) {
    Object.assign(this, { ports, spawnProcess, isOpen, now, startTimeoutMs, gate, innerPort });
    this.items = new Map();
  }

  async freePort() {
    const used = new Set([...this.items.values()].map((item) => item.port));
    for (let port = this.ports[0]; port <= this.ports[1]; port += 1) if (!used.has(port) && !(await this.isOpen(port))) return port;
    throw Object.assign(new Error("Plus aucun port libre pour un aperçu."), { statusCode: 503 });
  }

  // Un worktree n'a pas de node_modules: on réutilise celui du dossier principal plutôt que tout réinstaller.
  async ensureModules(cwd) {
    if (await exists(path.join(cwd, "node_modules"))) return "present";
    const { stdout } = await execFileAsync("git", ["-C", cwd, "worktree", "list", "--porcelain"], { timeout: 5000 }).catch(() => ({ stdout: "" }));
    const main = stdout.match(/^worktree (.+)$/m)?.[1];
    if (main && path.resolve(main) !== path.resolve(cwd) && await exists(path.join(main, "node_modules"))) {
      await fs.symlink(path.join(main, "node_modules"), path.join(cwd, "node_modules"), "dir");
      return "linked";
    }
    return "missing";
  }

  status(id) {
    const item = this.items.get(id);
    if (!item) return { running: false };
    return { running: item.state !== "exited", state: item.state, port: item.port, script: item.script, cwd: item.cwd, startedAt: item.startedAt, exitCode: item.exitCode ?? null, log: item.log.slice(-LOG_MAX) };
  }

  async start(id, cwd) {
    const current = this.items.get(id);
    if (current && current.state !== "exited") {
      if (current.cwd === cwd) return this.status(id);
      this.stop(id);
    }
    const pkgFile = path.join(cwd, "package.json");
    if (!(await exists(pkgFile))) throw Object.assign(new Error("Pas de package.json dans le dossier de l'agent : aucun serveur de dev à lancer."), { statusCode: 422 });
    const pkg = JSON.parse(await fs.readFile(pkgFile, "utf8"));
    if (!previewCommand(pkg, 0)) throw Object.assign(new Error("Aucun script dev, start, serve ou preview dans package.json."), { statusCode: 422 });
    const port = await this.freePort();
    const target = this.gate ? await this.innerPort() : port;
    const command = previewCommand(pkg, target, this.gate ? "127.0.0.1" : "0.0.0.0");
    // Ouverte avant le lancement : le port public est pris tout de suite et aucun événement du processus n'est manqué.
    const gate = this.gate ? await this.gate({ port, target }) : null;
    const modules = await this.ensureModules(cwd).catch((error) => { gate?.close(); throw error; });
    const item = { cwd, port, script: command.script, state: "starting", startedAt: new Date(this.now()).toISOString(), log: modules === "linked" ? "node_modules partagé avec le dossier principal.\n" : "" };
    const args = modules === "missing" ? ["-c", `npm install --no-audit --no-fund && npm ${command.args.map((arg) => `'${arg}'`).join(" ")}`] : null;
    let child;
    try {
      child = args
        ? this.spawnProcess("sh", args, { cwd, env: { ...process.env, ...command.env }, detached: true, stdio: ["ignore", "pipe", "pipe"] })
        : this.spawnProcess("npm", command.args, { cwd, env: { ...process.env, ...command.env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) { gate?.close(); throw error; }
    item.child = child;
    Object.assign(item, { target, gate });
    const append = (chunk) => { item.log = (item.log + String(chunk).replace(/\x1b\[[0-9;]*m/g, "")).slice(-LOG_MAX * 2); };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("exit", (code) => { item.state = "exited"; item.exitCode = code; item.gate?.close(); });
    child.on("error", (error) => { append(`${error.message}\n`); item.state = "exited"; item.gate?.close(); });
    this.items.set(id, item);
    const deadline = this.now() + this.startTimeoutMs;
    const watch = async () => {
      while (item.state === "starting" && this.now() < deadline) {
        if (await this.isOpen(target)) { item.state = "ready"; return; }
        await new Promise((resolve) => setTimeout(resolve, 700));
      }
      if (item.state === "starting") { append("Le serveur n'a pas ouvert son port à temps.\n"); this.stop(id); }
    };
    item.ready = watch();
    return this.status(id);
  }

  stop(id) {
    const item = this.items.get(id);
    if (!item) return { running: false };
    if (item.state !== "exited" && item.child?.pid) {
      try { process.kill(-item.child.pid, "SIGTERM"); } catch { try { item.child.kill("SIGTERM"); } catch { /* déjà fini */ } }
      const pid = item.child.pid;
      setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch { /* fini */ } }, 5000).unref?.();
    }
    item.state = "exited";
    item.gate?.close();
    this.items.delete(id);
    return { running: false };
  }

  forget(ids) {
    for (const id of [...this.items.keys()]) if (!ids.has(id)) this.stop(id);
  }

  stopAll() { for (const id of [...this.items.keys()]) this.stop(id); }
}
