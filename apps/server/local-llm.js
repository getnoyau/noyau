// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { heavySpawn } from "./heavy-process.js";
import { TASK_PAUSED } from "./observability.js";
import { terminatePid } from "./process-reaper.js";

const ELF_ARCH = { 0x3e: "x64", 0xb7: "arm64" };
const MACHO_ARCH = { 0x01000007: "x64", 0x0100000c: "arm64" };

// Read from the first bytes of a binary. An unknown format (a script, a universal binary) is left to the kernel to judge.
export function runsHere(header, { platform = process.platform, arch = process.arch } = {}) {
  if (header.length < 20) return true;
  if (header.readUInt32BE(0) === 0x7f454c46) return platform === "linux" && (ELF_ARCH[header.readUInt16LE(18)] ?? arch) === arch;
  if (header.readUInt32LE(0) !== 0xfeedfacf) return true;
  const built = MACHO_ARCH[header.readUInt32LE(4)] ?? arch;
  // Rosetta runs an Intel build on Apple silicon.
  return platform === "darwin" && (built === arch || built === "x64");
}

// Small local model served by llama-server: no AI quota consumption.
// The server starts on demand, handles one request at a time, then stops when idle.
export class LocalLlm {
  constructor({
    dataDir,
    port = 8110,
    host = "127.0.0.1",
    threads = 3,
    // Bursts (agent creation, todo triage) come minutes apart: a 3.5 GB reload every 2 min cost more than the memory kept.
    idleMs = 10 * 60_000,
    // Short delay again when memory is tight, so the model never competes with the agents.
    tightIdleMs = 2 * 60_000,
    tightFreeMb = 4096,
    freeMemMb = () => os.freemem() / (1024 * 1024),
    // Background tasks: the Noyau server, the desktop and agents come first.
    nice = 15,
    // The 3B takes over a minute to load on CPU: give it time.
    startTimeoutMs = 240_000,
    requestTimeoutMs = 60_000,
    spawnFn = heavySpawn("local-model"),
    // The kernel stops the model if Noyau dies without running its shutdown (crash, OOM kill).
    setpriv = process.platform === "linux" && existsSync("/usr/bin/setpriv") ? "/usr/bin/setpriv" : null,
    fetchFn = fetch,
    now = () => Date.now(),
  }) {
    this.dir = path.join(path.resolve(dataDir), "llm");
    this.port = port;
    this.host = host;
    this.threads = threads;
    this.idleMs = idleMs;
    this.tightIdleMs = tightIdleMs;
    this.tightFreeMb = tightFreeMb;
    this.freeMemMb = freeMemMb;
    this.nice = nice;
    this.startTimeoutMs = startTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.spawnFn = spawnFn;
    this.setpriv = setpriv;
    this.fetchFn = fetchFn;
    this.now = now;
    // The 3B takes ~2.1 GB: only load it if the memory guard margin (2.5 GB) remains afterward.
    this.largeModelFreeMb = 4600;
    this.model = null;
    this.server = null;
    this.starting = null;
    this.queue = Promise.resolve();
    this.idleTimer = null;
    this.lastError = null;
    // Set by the memory guard: true while the machine has no memory to spare for a model.
    this.isHeld = async () => false;
  }

  get binary() {
    return path.join(this.dir, "build", "bin", "llama-server");
  }

  // Two sizes: the 3B reasons (ranking, duplicates), the 1.5B only proofreads.
  // The machine does not always have room to load the large one: chosen at startup.
  get models() {
    return { large: path.join(this.dir, "qwen3b.gguf"), small: path.join(this.dir, "qwen.gguf") };
  }

  async pickModel() {
    const { large, small } = this.models;
    const [hasLarge, hasSmall] = await Promise.all([large, small].map((file) => fs.stat(file).then(() => true).catch(() => false)));
    const freeMb = os.freemem() / (1024 * 1024);
    if (hasLarge && freeMb >= this.largeModelFreeMb) return large;
    if (hasSmall) return small;
    return hasLarge ? large : null;
  }

  get endpoint() {
    return `http://${this.host}:${this.port}/v1/chat/completions`;
  }

  async installed() {
    const binary = await fs.stat(this.binary).then(() => true).catch(() => false);
    return binary && Boolean(await this.pickModel());
  }

  // A data folder moved from another computer brings its binary along.
  async madeForAnotherSystem() {
    const file = await fs.open(this.binary).catch(() => null);
    if (!file) return false;
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(20), 0, 20, 0);
      return !runsHere(buffer.subarray(0, bytesRead));
    } finally {
      await file.close();
    }
  }

  async healthy() {
    try {
      const response = await this.fetchFn(`http://${this.host}:${this.port}/health`, { signal: AbortSignal.timeout(1500) });
      return response.ok;
    } catch {
      return false;
    }
  }

  async ensure() {
    if (await this.healthy()) return true;
    if (this.starting) return this.starting;
    if (await this.isHeld()) throw Object.assign(new Error("Local model paused: this machine is low on memory."), { code: TASK_PAUSED });
    // Another call may have started it during the wait.
    if (this.starting) return this.starting;
    if (!(await this.installed())) {
      this.lastError = "Local model missing. Run scripts/local-llm-install.sh.";
      return false;
    }
    if (await this.madeForAnotherSystem()) {
      this.lastError = "The local model was made for another system. Run scripts/local-llm-install.sh to install it again.";
      return false;
    }
    if (this.starting) return this.starting;

    this.starting = (async () => {
      this.model = await this.pickModel();
      if (!this.model) {
        this.lastError = "No local model available.";
        return false;
      }
      const args = [
        "-m", this.model,
        "-t", String(this.threads),
        "-c", "2048",
        "--port", String(this.port),
        "--host", this.host,
      ];
      // nice runs the binary in its place: same pid, and reapOrphans still recognizes it.
      const command = [...(this.setpriv ? [this.setpriv, "--pdeathsig", "TERM", "--"] : []), ...(this.nice ? ["nice", "-n", String(this.nice)] : []), this.binary, ...args];
      this.server = this.spawnFn(command[0], command.slice(1), { stdio: ["ignore", "ignore", "ignore"], detached: false });
      const child = this.server;
      // Restartable on demand: it is the one the Linux kernel should sacrifice first if RAM runs short.
      if (child?.pid) void fs.writeFile(`/proc/${child.pid}/oom_score_adj`, "700").catch(() => {});
      let failed = false;
      child.on("error", (error) => {
        failed = true;
        this.lastError = `Local model: ${error.message}`;
        if (this.server === child) this.server = null;
      });
      child.on("exit", (code, signal) => {
        failed = true;
        if (this.server === child) this.server = null;
        if (code || signal) this.lastError = `Local model stopped: ${signal || code}`;
      });

      const deadline = this.now() + this.startTimeoutMs;
      while (!failed && this.now() < deadline) {
        if (await this.healthy()) {
          this.lastError = null;
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!failed) this.lastError = "The local model did not start in time.";
      this.stop();
      return false;
    })().finally(() => { this.starting = null; });

    return this.starting;
  }

  // The service keeps its children across restarts (tmux agents): each relaunch left a ~1 GB model in memory.
  async reapOrphans({ proc = "/proc", terminate = terminatePid } = {}) {
    let killed = 0;
    const pending = [];
    const entries = await fs.readdir(proc).catch(() => []);
    for (const entry of entries) {
      if (!/^\d+$/.test(entry) || Number(entry) === this.server?.pid || Number(entry) === process.pid) continue;
      const args = await fs.readFile(path.join(proc, entry, "cmdline"), "utf8").then((text) => text.split("\0"), () => []);
      if (args[0] !== this.binary || !args.includes(String(this.port))) continue;
      killed += 1;
      pending.push(terminate(Number(entry), { timeoutMs: 5000 }));
    }
    await Promise.all(pending);
    return killed;
  }

  stop() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    try { this.server?.kill("SIGTERM"); } catch { /* deja parti */ }
    this.server = null;
  }

  // Shutdown: the service keeps its other children (tmux agents), so the model must be gone before Noyau exits.
  async stopAndWait(timeoutMs = 4000, terminate = terminatePid) {
    const pid = this.server?.pid;
    this.stop();
    return pid ? terminate(pid, { timeoutMs }) : true;
  }

  // The model takes 1.7 GB of memory: release it when nothing arrives anymore.
  scheduleIdleStop() {
    clearTimeout(this.idleTimer);
    if (!this.idleMs) return;
    const delay = this.freeMemMb() < this.tightFreeMb ? Math.min(this.idleMs, this.tightIdleMs) : this.idleMs;
    this.idleTimer = setTimeout(() => this.stop(), delay);
    this.idleTimer.unref?.();
  }

  // One request at a time: the model runs on the CPU, parallelizing would slow it.
  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.then(() => {}, () => {});
    return next;
  }

  async chat(messages, { maxTokens = 200, temperature = 0.1 } = {}) {
    return this.enqueue(async () => {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
      if (!(await this.ensure())) throw new Error(this.lastError || "Local model unavailable.");
      try {
        const response = await this.fetchFn(this.endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: "local", messages, temperature, max_tokens: maxTokens }),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
        if (!response.ok) throw new Error(`Local model: error ${response.status}`);
        const payload = await response.json();
        return String(payload?.choices?.[0]?.message?.content || "").trim();
      } finally {
        this.scheduleIdleStop();
      }
    });
  }
}
