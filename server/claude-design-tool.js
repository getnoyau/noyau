// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import path from "node:path";
import { canonicalPath, realInside } from "./real-path.js";

// Only what the claude CLI needs (locale, PATH, its own login and proxy settings): never the server's tokens or secrets.
const DESIGN_ENV = new Set(["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TERM", "TZ", "TMPDIR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS"]);
const NO_TELEMETRY = { DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_BUG_COMMAND: "1", DO_NOT_TRACK: "1" };

export function designEnv(source = process.env) {
  return { ...Object.fromEntries(Object.entries(source).filter(([key, value]) => DESIGN_ENV.has(key) && value != null)), ...NO_TELEMETRY };
}

const DESIGN_SYSTEM_PROMPT = "Tu es Claude Design. Traite la demande design/UI/UX/graphisme/images dans ce projet. Le code source, pages HTML, CSS, composants et maquettes codées s'écrivent DIRECTEMENT dans le projet (JAMAIS dans les fichiers partagés Noyau). Les Fichiers Partagés Noyau sont réservés UNIQUEMENT aux images bitmap/vectorielles générées ou documents finaux non-code (PNG, JPG, SVG, WebP) pour éviter tout chemin local /tmp/... inaccessible à distance. Résume clairement tes actions et les fichiers créés ou modifiés.";

export class ClaudeDesignTool {
  constructor({ claudeBinary = "claude", store = null, projects = null, workspaceRoot = process.cwd(), timeout = 10 * 60_000, spawnFn = spawn } = {}) {
    this.claudeBinary = claudeBinary;
    this.store = store;
    this.projects = projects;
    this.workspaceRoot = workspaceRoot;
    this.timeout = timeout;
    this.spawnFn = spawnFn;
  }

  resolveCwd(callerSessionId, requestedCwd = null) {
    if (requestedCwd) return path.resolve(requestedCwd);
    if (callerSessionId && this.store) {
      const caller = this.store.get(callerSessionId);
      if (caller?.cwd) return path.resolve(caller.cwd);
      if (caller?.projectId && this.projects) {
        const project = this.projects.get(caller.projectId);
        if (project?.rootPath) return path.resolve(project.rootPath);
      }
    }
    return path.resolve(this.workspaceRoot);
  }

  async run({ callerSessionId = null, cwd = null, prompt, fullAccess = false, allowedRoot = null }) {
    // It runs claude with every permission, outside bwrap: the caller must hold full access, checked here as well as in the route.
    if (fullAccess !== true) throw Object.assign(new Error("Claude Design demande le droit d'accès complet, hors bac à sable."), { statusCode: 403 });
    const task = String(prompt || "").trim().slice(0, 50_000);
    if (!task) throw new Error("Demande Claude Design requise.");
    const targetCwd = canonicalPath(this.resolveCwd(callerSessionId, cwd));
    if (allowedRoot && !realInside(targetCwd, allowedRoot)) throw Object.assign(new Error("Dossier hors de celui de l'agent appelant."), { statusCode: 403 });

    const fullPrompt = `${DESIGN_SYSTEM_PROMPT}\n\nDemande:\n${task}`;
    const reply = await new Promise((resolve, reject) => {
      const args = ["-p", "--dangerously-skip-permissions", "--output-format", "text"];
      const child = this.spawnFn(this.claudeBinary, args, {
        cwd: targetCwd,
        env: designEnv(),
        stdio: ["pipe", "pipe", "pipe"],
      });
      let output = "";
      let errorOutput = "";
      child.stdout.on("data", (chunk) => { output = `${output}${chunk}`.slice(0, 500_000); });
      child.stderr.on("data", (chunk) => { errorOutput = `${errorOutput}${chunk}`.slice(-8000); });
      child.on("error", reject);
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new Error("Claude Design : délai dépassé (10 min)."));
      }, this.timeout);
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(new Error(`Claude Design (${code}): ${errorOutput.trim() || "échec d'exécution"}`));
        resolve(output.trim());
      });
      child.stdin.end(fullPrompt);
    });

    if (!reply) throw new Error("Claude Design : réponse vide.");
    return { prompt: task, response: reply, cwd: targetCwd, success: true };
  }
}

