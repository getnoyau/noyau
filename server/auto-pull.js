// SPDX-License-Identifier: AGPL-3.0-only
// Pull automatique : avance (fast-forward) les dossiers principaux propres, sur leur branche par défaut, quand leur
// amont a de nouveaux commits. Rien n'est jamais fusionné ni écrasé : chaque refus est expliqué.
import { execFile } from "node:child_process";
import { projectExecFile } from "./project-exec.js";
import { promisify } from "node:util";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
export const AUTO_PULL_INTERVAL_MS = 5 * 60_000;

const REASONS = {
  "not-default-branch": "pas sur la branche par défaut",
  "no-upstream": "pas de branche amont",
  "local-changes": "modifications locales",
  "local-commits": "commits locaux non poussés",
  "fetch-failed": "récupération impossible (réseau ou accès)",
  "detached": "HEAD détaché",
  "up-to-date": "déjà à jour",
};
export const reasonText = (code) => REASONS[code] || code;

export async function defaultBranch(dir, run = execFileAsync) {
  const g = (args) => run("git", args, { cwd: dir, timeout: 5000 }).then(({ stdout }) => String(stdout).trim(), () => "");
  const head = await g(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (head) return head.replace(/^origin\//, "");
  for (const name of ["main", "master", "trunk", "develop"]) if (await g(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`])) return name;
  return null;
}

/** Un dépôt : { status: "pulled"|"skipped", reason?, from?, to?, commits? }. */
export async function pullRepository(dir, { run = execFileAsync, fetchTimeout = 60_000 } = {}) {
  const g = (args, timeout = 10_000) => run("git", args, { cwd: dir, timeout }).then(({ stdout }) => String(stdout).trim());
  const safe = (args, timeout) => g(args, timeout).catch(() => null);
  const branch = await safe(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!branch) return { status: "skipped", reason: "detached" };
  const preferred = await defaultBranch(dir, run);
  if (preferred && branch !== preferred) return { status: "skipped", reason: "not-default-branch", branch };
  const upstream = await safe(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  if (!upstream) return { status: "skipped", reason: "no-upstream", branch };
  // Fichiers non suivis compris : un fast-forward pourrait les écraser.
  if (await safe(["status", "--porcelain", "--untracked-files=normal"])) return { status: "skipped", reason: "local-changes", branch };
  const remote = upstream.split("/")[0];
  if ((await safe(["fetch", "--quiet", "--no-tags", remote], fetchTimeout)) === null) return { status: "skipped", reason: "fetch-failed", branch };
  const [ahead, behind] = String(await safe(["rev-list", "--left-right", "--count", `HEAD...@{u}`]) || "0 0").split(/\s+/).map(Number);
  if (ahead > 0) return { status: "skipped", reason: "local-commits", branch, ahead, behind };
  if (!behind) return { status: "skipped", reason: "up-to-date", branch };
  const from = await safe(["rev-parse", "--short", "HEAD"]);
  if ((await safe(["merge", "--ff-only", "--quiet", "@{u}"], 120_000)) === null) return { status: "skipped", reason: "local-changes", branch };
  return { status: "pulled", branch, from, to: await safe(["rev-parse", "--short", "HEAD"]), commits: behind };
}

/**
 * Tourne en tâche de fond. projects() rend [{ id, repositories: [chemins] }] des projets dont autoPull est actif.
 * Dernier résultat par projet gardé pour l'interface.
 */
export class AutoPullService {
  constructor({ projects, intervalMs = AUTO_PULL_INTERVAL_MS, run = execFileAsync, now = () => Date.now(), onPulled = () => {} } = {}) {
    Object.assign(this, { projects, intervalMs, run, now, onPulled });
    this.last = new Map();
    this.running = false;
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.intervalMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  async pullProject(id, repositories) {
    const results = [];
    for (const dir of repositories) results.push({ path: dir, ...(await pullRepository(dir, { run: this.run }).catch((error) => ({ status: "skipped", reason: error.message }))) });
    const entry = { at: new Date(this.now()).toISOString(), results };
    this.last.set(id, entry);
    if (results.some((item) => item.status === "pulled")) this.onPulled({ projectId: id, results });
    return entry;
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (const project of await this.projects()) await this.pullProject(project.id, project.repositories);
    } finally {
      this.running = false;
    }
  }

  status(id) { return this.last.get(id) || null; }
}
