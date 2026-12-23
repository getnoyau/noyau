// SPDX-License-Identifier: AGPL-3.0-only
// One-click engine install from the guide: only fixed, known-in-advance commands are run.
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { isMissingPlatformPackage, readCliVersion } from "./engine-npm.js";

const LOG_LIMIT = 8000;
const NPM_PACKAGES = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };
const execFileAsync = promisify(execFile);

/** Commands per engine (argv, never a string from the client). npm in a user prefix: no sudo. */
export function engineInstallCommands(home = os.homedir()) {
  return {
    // pipefail: without curl or network, the failure surfaces instead of a false "installed". Without curl, npm (always there with Noyau).
    claude: ["bash", ["-c", 'set -o pipefail; if command -v curl >/dev/null 2>&1; then curl -fsSL https://claude.ai/install.sh | bash; else npm install -g --prefix "$1" @anthropic-ai/claude-code; fi', "install-claude", path.join(home, ".local")]],
    codex: ["npm", ["install", "-g", "--prefix", path.join(home, ".local"), "@openai/codex"]],
  };
}

export function createEngineInstaller({ home = os.homedir(), env = process.env, spawnProcess = spawn, commands = engineInstallCommands(home), run = execFileAsync, onInstalled = async () => {} } = {}) {
  const jobs = new Map();
  const view = (id) => {
    const job = jobs.get(id);
    return job ? { id, state: job.state, code: job.code, log: job.log, startedAt: job.startedAt, endedAt: job.endedAt } : { id, state: "idle" };
  };
  return {
    installable: (id) => Object.hasOwn(commands, id),
    status: view,
    start(id) {
      if (!Object.hasOwn(commands, id)) throw Object.assign(new Error("This engine cannot be installed from Noyau. Follow its installation instructions."), { status: 400 });
      if (jobs.get(id)?.state === "running") return view(id);
      const [command, args] = commands[id];
      const prefix = path.join(home, ".local");
      const binDir = path.join(prefix, "bin");
      const childEnv = { ...env, PATH: `${binDir}${path.delimiter}${env.PATH || ""}` };
      const job = { state: "running", code: null, log: `$ ${[command, ...args].join(" ")}\n`, startedAt: new Date().toISOString(), endedAt: null };
      jobs.set(id, job);
      const append = (chunk) => { job.log = (job.log + chunk).slice(-LOG_LIMIT); };
      const execute = (file, argv) => new Promise((resolve) => {
        const child = spawnProcess(file, argv, { cwd: home, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout?.on("data", append);
        child.stderr?.on("data", append);
        child.once("error", (error) => { append(`\n${error.message}\n`); resolve(null); });
        child.once("close", resolve);
      });
      const verify = () => readCliVersion(run, path.join(binDir, id), { env: childEnv });
      const install = async () => {
        const code = await execute(command, args);
        if (code !== 0) return code;
        try { await verify(); }
        catch (error) {
          if (!isMissingPlatformPackage(error)) throw error;
          append(`\n${error.message}\nInstalling again from scratch.\n`);
          await execute("npm", ["uninstall", "-g", "--prefix", prefix, NPM_PACKAGES[id]]);
          const again = await execute(command, args);
          if (again !== 0) return again;
          await verify();
        }
        // "done" only once the server sees the new binary, so the page's refresh finds the engine installed.
        await Promise.resolve().then(() => onInstalled(id)).catch(() => {});
        return 0;
      };
      install()
        .catch((error) => { append(`\n${error.message}\n`); return 1; })
        .then((code) => { job.code = code; job.state = code === 0 ? "done" : "failed"; job.endedAt = new Date().toISOString(); });
      return view(id);
    },
  };
}

export function registerEngineInstallRoutes(app, { isAdmin, onInstalled, installer = createEngineInstaller({ onInstalled }) }) {
  const guard = (request, response) => {
    if (isAdmin(request)) return true;
    response.status(403).json({ error: "Administrators only." });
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
