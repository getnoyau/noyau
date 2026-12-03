// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { terminatePid } from "./process-reaper.js";

// Petit modele local servi par llama-server: aucune consommation de quota IA.
// Le serveur demarre a la demande, traite une requete a la fois, puis s'arrete quand il ne sert plus.
export class LocalLlm {
  constructor({
    dataDir,
    port = 8110,
    host = "127.0.0.1",
    threads = 3,
    // 2 Go rendus vite: les appels arrivent par rafales (création d'agent, tri des todos), pas en continu.
    idleMs = 2 * 60_000,
    // Tâches de fond: le serveur Noyau, le bureau et les agents passent avant.
    nice = 15,
    // Le 3B met plus d'une minute a se charger sur processeur: on lui laisse le temps.
    startTimeoutMs = 240_000,
    requestTimeoutMs = 60_000,
    spawnFn = spawn,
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
    this.nice = nice;
    this.startTimeoutMs = startTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.spawnFn = spawnFn;
    this.setpriv = setpriv;
    this.fetchFn = fetchFn;
    this.now = now;
    // Le 3B occupe ~2,1 Go: on ne le charge que s'il reste ensuite la marge du garde-fou mémoire (2,5 Go).
    this.largeModelFreeMb = 4600;
    this.model = null;
    this.server = null;
    this.starting = null;
    this.queue = Promise.resolve();
    this.idleTimer = null;
    this.lastError = null;
  }

  get binary() {
    return path.join(this.dir, "build", "bin", "llama-server");
  }

  // Deux tailles: le 3B raisonne (classement, doublons), le 1.5B se contente de relire.
  // La machine n'a pas toujours de quoi charger le grand: on choisit au demarrage.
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
    if (!(await this.installed())) {
      this.lastError = "Modèle local absent: lancer scripts/local-llm-install.sh.";
      return false;
    }

    this.starting = (async () => {
      this.model = await this.pickModel();
      if (!this.model) {
        this.lastError = "Aucun modèle local disponible.";
        return false;
      }
      const args = [
        "-m", this.model,
        "-t", String(this.threads),
        "-c", "2048",
        "--port", String(this.port),
        "--host", this.host,
      ];
      // nice exécute le binaire à sa place: même pid, et reapOrphans le reconnaît toujours.
      const command = [...(this.setpriv ? [this.setpriv, "--pdeathsig", "TERM", "--"] : []), ...(this.nice ? ["nice", "-n", String(this.nice)] : []), this.binary, ...args];
      this.server = this.spawnFn(command[0], command.slice(1), { stdio: ["ignore", "ignore", "ignore"], detached: false });
      const child = this.server;
      // Redémarrable à la demande : c'est lui que le noyau Linux doit sacrifier en premier si la RAM manque.
      if (child?.pid) void fs.writeFile(`/proc/${child.pid}/oom_score_adj`, "700").catch(() => {});
      let failed = false;
      child.on("error", (error) => {
        failed = true;
        this.lastError = `Modèle local: ${error.message}`;
        if (this.server === child) this.server = null;
      });
      child.on("exit", (code, signal) => {
        failed = true;
        if (this.server === child) this.server = null;
        if (code || signal) this.lastError = `Modèle local arrêté: ${signal || code}`;
      });

      const deadline = this.now() + this.startTimeoutMs;
      while (!failed && this.now() < deadline) {
        if (await this.healthy()) {
          this.lastError = null;
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (!failed) this.lastError = "Le modèle local n'a pas démarré à temps.";
      this.stop();
      return false;
    })().finally(() => { this.starting = null; });

    return this.starting;
  }

  // Le service garde ses enfants au redémarrage (agents tmux): chaque relance laissait un modèle de ~1 Go en mémoire.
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

  // Le modele tient 1,7 Go en memoire: on le libere quand plus rien n'arrive.
  scheduleIdleStop() {
    clearTimeout(this.idleTimer);
    if (!this.idleMs) return;
    this.idleTimer = setTimeout(() => this.stop(), this.idleMs);
    this.idleTimer.unref?.();
  }

  // Une requete a la fois: le modele tourne sur le processeur, le paralleliser le ralentirait.
  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.then(() => {}, () => {});
    return next;
  }

  async chat(messages, { maxTokens = 200, temperature = 0.1 } = {}) {
    return this.enqueue(async () => {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
      if (!(await this.ensure())) throw new Error(this.lastError || "Modèle local indisponible.");
      try {
        const response = await this.fetchFn(this.endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: "local", messages, temperature, max_tokens: maxTokens }),
          signal: AbortSignal.timeout(this.requestTimeoutMs),
        });
        if (!response.ok) throw new Error(`Modèle local: erreur ${response.status}`);
        const payload = await response.json();
        return String(payload?.choices?.[0]?.message?.content || "").trim();
      } finally {
        this.scheduleIdleStop();
      }
    });
  }
}
