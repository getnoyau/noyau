// SPDX-License-Identifier: AGPL-3.0-only
// Installation d'un moteur en un clic depuis le guide : seules des commandes fixes, connues d'avance, sont lancées.
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const LOG_LIMIT = 8000;

/** Commandes par moteur (argv, jamais une chaîne venue du client). npm en préfixe utilisateur : pas de sudo. */
export function engineInstallCommands(home = os.homedir()) {
  return {
    // pipefail : sans curl ou sans réseau, l'échec remonte au lieu d'un faux « installé ». Sans curl, npm (toujours là avec Noyau).
    claude: ["bash", ["-c", 'set -o pipefail; if command -v curl >/dev/null 2>&1; then curl -fsSL https://claude.ai/install.sh | bash; else npm install -g --prefix "$1" @anthropic-ai/claude-code; fi', "install-claude", path.join(home, ".local")]],
    codex: ["npm", ["install", "-g", "--prefix", path.join(home, ".local"), "@openai/codex"]],
  };
}

export function createEngineInstaller({ home = os.homedir(), env = process.env, spawnProcess = spawn, commands = engineInstallCommands(home) } = {}) {
  const jobs = new Map();
  const view = (id) => {
    const job = jobs.get(id);
    return job ? { id, state: job.state, code: job.code, log: job.log, startedAt: job.startedAt, endedAt: job.endedAt } : { id, state: "idle" };
  };
  return {
    installable: (id) => Object.hasOwn(commands, id),
    status: view,
    start(id) {
      if (!Object.hasOwn(commands, id)) throw Object.assign(new Error("Ce moteur ne s'installe pas depuis Noyau : suis ses instructions."), { status: 400 });
      if (jobs.get(id)?.state === "running") return view(id);
      const [command, args] = commands[id];
      const job = { state: "running", code: null, log: `$ ${[command, ...args].join(" ")}\n`, startedAt: new Date().toISOString(), endedAt: null };
      jobs.set(id, job);
      const append = (chunk) => { job.log = (job.log + chunk).slice(-LOG_LIMIT); };
      const binDir = path.join(home, ".local", "bin");
      const child = spawnProcess(command, args, { cwd: home, env: { ...env, PATH: `${binDir}${path.delimiter}${env.PATH || ""}` }, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout?.on("data", append);
      child.stderr?.on("data", append);
      const finish = (code, error) => {
        if (job.state !== "running") return;
        if (error) append(`\n${error.message}\n`);
        job.code = code;
        job.state = code === 0 ? "done" : "failed";
        job.endedAt = new Date().toISOString();
      };
      child.once("error", (error) => finish(null, error));
      child.once("close", (code) => finish(code));
      return view(id);
    },
  };
}

export function registerEngineInstallRoutes(app, { isAdmin, installer = createEngineInstaller() }) {
  const guard = (request, response) => {
    if (isAdmin(request)) return true;
    response.status(403).json({ error: "Réservé aux administrateurs." });
    return false;
  };
  app.get("/api/setup/agents/:id/install", (request, response) => {
    if (!guard(request, response)) return;
    response.set("Cache-Control", "no-store").json(installer.status(request.params.id));
  });
  app.post("/api/setup/agents/:id/install", (request, response) => {
    if (!guard(request, response)) return;
    try { response.status(202).json(installer.start(request.params.id)); }
    catch (error) { response.status(error.status || 500).json({ error: error.message }); }
  });
  return installer;
}
