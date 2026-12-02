// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from "node:child_process";
import { projectExecFile } from "./project-exec.js";
import { promisify } from "node:util";
import { rankFiles } from "../shared/file-mention.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const FILE_CACHE_MS = 20_000;
const MAX_FILES = 50_000;
const ENGINE_LABELS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

// Fichiers du dossier de l'agent pour « @ » : suivis et non ignorés par git, sinon rg --files.
export class WorkspaceFiles {
  constructor({ run = execFileAsync, now = Date.now } = {}) {
    this.run = run;
    this.now = now;
    this.cache = new Map();
  }

  async list(cwd) {
    if (!cwd) return [];
    const cached = this.cache.get(cwd);
    if (cached && this.now() - cached.at < FILE_CACHE_MS) return cached.files;
    const options = { cwd, timeout: 8000, maxBuffer: 64 * 1024 * 1024 };
    const stdout = await this.run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], options)
      .then((result) => result.stdout)
      .catch(() => this.run("rg", ["--files", "-0"], options).then((result) => result.stdout, () => ""));
    const files = [...new Set(String(stdout).split("\0").filter(Boolean))].slice(0, MAX_FILES);
    this.cache.set(cwd, { at: this.now(), files });
    return files;
  }

  async search(cwd, query, limit = 8) {
    return rankFiles(await this.list(cwd), String(query || "").slice(0, 200), limit);
  }
}

// Modèles de tous les moteurs installés, pour les citer sans changer celui de l'agent.
export async function mentionModels({ catalog, providers }) {
  const extra = (providers?.list?.() || []).filter((engine) => engine?.installed).map((engine) => ({ id: engine.id, label: engine.label || engine.name || engine.id }));
  const engines = [...Object.entries(ENGINE_LABELS).map(([id, label]) => ({ id, label })), ...extra.filter((engine) => !ENGINE_LABELS[engine.id])];
  const results = await Promise.all(engines.map(async (engine) => {
    const { models = [] } = await catalog.options(engine.id).catch(() => ({ models: [] }));
    return models.map((model) => ({ engine: engine.id, engineLabel: engine.label, id: model.id, label: model.label || model.id }));
  }));
  return results.flat().filter((model) => model.id);
}
