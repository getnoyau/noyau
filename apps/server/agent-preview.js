// SPDX-License-Identifier: AGPL-3.0-only
// Live preview: the project's dev server, started in the agent's folder (its worktree).
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { projectExecFile, projectSpawn } from "./project-exec.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const LOG_MAX = 6000;

// Picks the dev command and how to force its port and host.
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
  // gate({ port, target }): gateway that checks Host on the public port and relays to 127.0.0.1:target (see host-guard.js).
  constructor({ ports = [5310, 5399], spawnProcess = projectSpawn, isOpen = portOpen, now = () => Date.now(), startTimeoutMs = 90_000, gate = null, innerPort = null } = {}) {
    Object.assign(this, { ports, spawnProcess, isOpen, now, startTimeoutMs, gate, innerPort });
    this.items = new Map();
  }

  async freePort() {
    const used = new Set([...this.items.values()].map((item) => item.port));
    for (let port = this.ports[0]; port <= this.ports[1]; port += 1) if (!used.has(port) && !(await this.isOpen(port))) return port;
    throw Object.assign(new Error("No free port available for a preview."), { statusCode: 503 });
  }

  // A worktree has no node_modules: reuse the main folder's instead of reinstalling everything.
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
    if (!(await exists(pkgFile))) throw Object.assign(new Error("No package.json in the agent's folder: no dev server to launch."), { statusCode: 422 });
    const pkg = JSON.parse(await fs.readFile(pkgFile, "utf8"));
    if (!previewCommand(pkg, 0)) throw Object.assign(new Error("No dev, start, serve, or preview script in package.json."), { statusCode: 422 });
    const port = await this.freePort();
    const target = this.gate ? await this.innerPort() : port;
    const command = previewCommand(pkg, target, this.gate ? "127.0.0.1" : "0.0.0.0");
    // Opened before launch: the public port is taken right away and no process event is missed.
    const gate = this.gate ? await this.gate({ port, target }) : null;
    const modules = await this.ensureModules(cwd).catch((error) => { gate?.close(); throw error; });
    const item = { cwd, port, script: command.script, state: "starting", startedAt: new Date(this.now()).toISOString(), log: modules === "linked" ? "node_modules shared with the main folder.\n" : "" };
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
      if (item.state === "starting") { append("The server did not open its port in time.\n"); this.stop(id); }
    };
    item.ready = watch();
    return this.status(id);
  }

  stop(id) {
    const item = this.items.get(id);
    if (!item) return { running: false };
    if (item.state !== "exited" && item.child?.pid) {
      try { process.kill(-item.child.pid, "SIGTERM"); } catch { try { item.child.kill("SIGTERM"); } catch { /* already finished */ } }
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
