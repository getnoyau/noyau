// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Work that only exists in an agent's own worktree: changes not committed, or commits on no remote.
import fs from "node:fs/promises";
import path from "node:path";
import { projectExecFile } from "../project-exec.js";

const GIT_TIMEOUT_MS = 15_000;

/** @typedef {(command: string, args: string[], options: any) => Promise<{ stdout: any }>} Run */

/** @param {Run} run @param {string} cwd @param {string[]} args */
const git = async (run, cwd, args) => String((await run("git", args, { cwd, timeout: GIT_TIMEOUT_MS })).stdout).trim();

/** @param {string} folder @param {Run} run */
async function isLinkedWorktree(folder, run) {
  // Not a repository, or one that git refuses: no worktree of its own.
  const dirs = await git(run, folder, ["rev-parse", "--git-dir", "--git-common-dir"]).catch(() => "");
  const [own, common] = dirs.split("\n").map((dir) => path.resolve(folder, dir));
  return Boolean(dirs && common && own !== common);
}

/** The worktrees made for this agent, or its folder when that is one. @param {any} entry @param {Run} run */
async function ownWorktrees(entry, run) {
  const known = (entry.worktree?.repositories || []).map((repo) => repo.path).filter(Boolean);
  if (known.length) return known;
  if (entry.worktree?.path) return [entry.worktree.path];
  return entry.cwd && await isLinkedWorktree(entry.cwd, run) ? [entry.cwd] : [];
}

/** @param {string} folder @param {string | null} base @param {Run} run */
async function holdsWork(folder, base, run) {
  // Already removed: nothing left to lose here.
  if (!await fs.stat(folder).then(() => true, (error) => { if (error.code === "ENOENT") return false; throw error; })) return false;
  if (await git(run, folder, ["status", "--porcelain"])) return true;
  // Merged into the branch it started from counts as delivered, also in a repository without a remote.
  const isBaseKnown = Boolean(base) && await git(run, folder, ["rev-parse", "--verify", "--quiet", `refs/heads/${base}`]).then(Boolean, () => false);
  const count = await git(run, folder, ["rev-list", "--count", "HEAD", "--not", "--remotes", ...(isBaseKnown ? [`refs/heads/${base}`] : [])]);
  return Number(count) > 0;
}

/** @param {any} entry @param {Run} [run] */
export async function hasUnpushedWork(entry, run = projectExecFile) {
  for (const folder of await ownWorktrees(entry, run)) if (await holdsWork(folder, entry.worktree?.base || null, run)) return true;
  return false;
}
