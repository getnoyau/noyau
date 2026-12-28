// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Puts a staged restore in place, all of it or none of it. Must run while no server holds the data folder.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { classifyDataEntry } from "./catalogue.js";
import { git, isRepository } from "./capture.js";
import { backupError } from "./format.js";
import { openJournal, present } from "./journal.js";
import { HOLD_FILE } from "./outgoing-hold.js";
import { checkRepository, inside } from "./untrusted.js";
import { cancelRestore, journalFile, pendingRestore, stagingDir } from "./restore.js";

const missing = (error) => { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; return null; };
/** Left free on every disk a restore writes to. */
const MARGIN = 64 * 1024 * 1024;
/** Given back before undoing, so that a full disk can still record it. */
const RESERVE = 1024 * 1024;

// Git's own words say why; the message of a failed command is only the command.
const firstLine = (error) => {
  const said = String(error.stderr || "").split("\n").find((line) => /^(fatal|error):/.test(line));
  return (said || String(error.message).split("\n")[0]).slice(0, 300);
};
const freeBytes = async (folder) => { const { bavail, bsize } = await fs.statfs(folder); return bavail * bsize; };

async function nearest(file) {
  for (let at = file; ; at = path.dirname(at)) {
    const stat = await fs.stat(at).catch(missing);
    if (stat) return { folder: at, dev: stat.dev };
    if (at === path.dirname(at)) throw new Error(`No folder exists above ${file}`);
  }
}

async function size(file) {
  const stat = await fs.lstat(file).catch(missing);
  if (!stat) return 0;
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const name of await fs.readdir(file)) total += await size(path.join(file, name));
  return total;
}

/** A rename costs nothing; what must be copied, to another disk or beside today's file, is counted before starting. */
async function checkSpace(plan, staging, dataDir, available) {
  const home = await nearest(dataDir);
  const needs = new Map();
  const need = (place, bytes) => needs.set(place.dev, { folder: place.folder, bytes: (needs.get(place.dev)?.bytes ?? MARGIN) + bytes });
  need(home, RESERVE);
  for (const op of plan.ops) {
    const place = await nearest(path.dirname(op.target));
    const staged = op.staged ? await size(path.join(staging, op.staged)) : 0;
    if (op.kind === "merge") { need(place, staged + await size(op.target)); need(home, await size(op.target)); }
    else if (place.dev !== home.dev) { need(place, staged); need(home, await size(op.target)); }
  }
  for (const repo of plan.repos) if (repo.bundle) need(await nearest(repo.root), 2 * await size(path.join(staging, repo.bundle)));
  for (const { folder, bytes } of needs.values()) {
    const free = await available(folder);
    if (free < bytes) throw backupError("no-space", `Not enough free space in ${folder}: ${Math.ceil(bytes / 1e6)} MB needed, ${Math.floor(free / 1e6)} MB free.`, 507);
  }
}

/** A missing repository is cloned again; an existing one keeps its files and only receives the saved commits. */
export async function restoreRepository(repo, bundle, target) {
  checkRepository(repo, target);
  const run = (cwd, args) => git(cwd, args, { env: { GIT_ALLOW_PROTOCOL: "https:ssh:file" } });
  const marker = path.join(repo.root, ".git", "noyau-restoring");
  let unreached = "";
  const existed = await isRepository(repo.root) && !(await present(marker));
  if (!existed) {
    if (!(await present(marker))) {
      // Checking out over files that are already there would replace them.
      const content = await fs.readdir(repo.root).catch(missing);
      if (content?.length) throw new Error("The folder is not empty and is not a repository.");
      await fs.mkdir(repo.root, { recursive: true });
      await run(repo.root, ["init", "-q"]);
      await fs.writeFile(marker, "");
    }
    const known = (await run(repo.root, ["remote"])).split("\n");
    for (const [name, url] of Object.entries(repo.remotes)) if (!known.includes(name)) await run(repo.root, ["remote", "add", "--", name, url]);
    for (const name of Object.keys(repo.remotes)) await run(repo.root, ["fetch", "-q", "--", name]).catch((error) => { unreached ||= `Its remote ${name} could not be reached (${firstLine(error)})`; });
  }
  // The saved commits build on the remote's: without it they cannot be put back.
  if (bundle) await run(repo.root, ["fetch", "-q", "--no-tags", "--", bundle, "+refs/*:refs/noyau/restored/*"]).catch((error) => { throw unreached ? new Error(unreached) : error; });
  if (existed) return { root: repo.root, state: "kept" };
  for (const [ref, sha] of Object.entries(repo.refs)) await run(repo.root, ["update-ref", ref, sha]);
  const [main, ...others] = repo.worktrees;
  const open = async (dir, tree) => {
    if (tree.branch && repo.refs[`refs/heads/${tree.branch}`]) await run(dir, ["checkout", "-q", "-f", tree.branch]);
    else if (tree.head) await run(dir, ["checkout", "-q", "-f", "--detach", tree.head]);
    else if (tree.branch) await run(dir, ["symbolic-ref", "HEAD", `refs/heads/${tree.branch}`]);
    if (tree.wip) await run(dir, ["restore", `--source=${tree.wip}`, "--worktree", "--", "."]);
  };
  if (main) await open(repo.root, main);
  for (const tree of others) {
    if (await fs.stat(tree.path).catch(missing)) continue;
    await run(repo.root, ["worktree", "add", "-q", "--detach", "--no-checkout", "--", tree.path]);
    await open(tree.path, tree);
  }
  for (const sha of [...repo.stashes].reverse()) await run(repo.root, ["stash", "store", "-m", "Restored from a backup", sha]);
  for (const ref of (await run(repo.root, ["for-each-ref", "--format=%(refname)", "refs/noyau/restored"])).split("\n").filter(Boolean)) await run(repo.root, ["update-ref", "-d", ref]);
  await fs.rm(marker, { force: true });
  return { root: repo.root, state: "restored" };
}

async function freshName(wanted) {
  let name = wanted;
  for (let next = 2; await present(name); next += 1) name = `${wanted}-${next}`;
  return name;
}

async function leaves(file, base) {
  let at = path.dirname(file);
  while (!(await present(at))) at = path.dirname(at);
  const [real, root] = await Promise.all([fs.realpath(at), fs.realpath(base).catch(missing)]);
  return root ? !inside(real, root) : false;
}

async function swap(journal, plan, { dataDir, staging, aside, failed }) {
  if (plan.full) {
    // Today's state leaves as a whole, so nothing newer than the backup stays mixed with it.
    for (const name of await fs.readdir(dataDir)) {
      const category = classifyDataEntry(name.replace(/\.prev$/, "")) ?? "secrets";
      if (name !== "backup" && !plan.keep?.includes(name) && plan.categories.includes(category)) await journal.setAside(path.join(dataDir, name), path.join(aside, "data", name));
    }
  }
  // Before today's files are replaced: restored state is never in place without the hold.
  if (plan.full || (plan.scope.type === "file" && plan.scope.r === "data" && plan.scope.p.endsWith(".json"))) {
    await journal.rewrite(path.join(dataDir, HOLD_FILE), path.join(aside, "data", HOLD_FILE), `${JSON.stringify({ since: new Date().toISOString(), snapshot: plan.snapshot })}\n`, 0o600);
  }
  let files = 0;
  for (const op of plan.ops) {
    if (op.base && await leaves(op.target, op.base)) { failed.push({ path: op.target, reason: "A link leads out of its folder." }); continue; }
    files += 1;
    const kept = path.join(aside, op.root.replaceAll(":", "-"), op.rel);
    if (op.kind === "merge") {
      const incoming = JSON.parse(await fs.readFile(path.join(staging, op.staged), "utf8"));
      const now = await present(op.target) ? JSON.parse(await fs.readFile(op.target, "utf8")) : {};
      for (const key of op.keys) if (Object.hasOwn(incoming, key)) now[key] = incoming[key];
      await journal.rewrite(op.target, kept, `${JSON.stringify(now, null, 2)}\n`, op.mode);
    } else {
      await journal.setAside(op.target, kept);
      await journal.place(op.target, op.kind === "link" ? { link: op.link } : { from: path.join(staging, op.staged) });
    }
  }
  return files;
}

/**
 * Applies the staged restore. A failure, or a crash found at the next call, puts today's files back. It only throws
 * when that could not be done: the data folder is then half changed and nothing must run on it.
 * @param {string} dataDir
 * @param {{ home?: string, available?: (folder: string) => Promise<number>, step?: (label: string) => unknown }} [options]
 */
export async function applyRestore(dataDir, { home = os.homedir(), available = freeBytes, step } = {}) {
  const plan = await pendingRestore(dataDir);
  if (!plan) return null;
  const staging = stagingDir(dataDir);
  const reserve = path.join(staging, "reserve");
  const aside = await freshName(path.join(dataDir, "backup", `before-restore-${plan.createdAt.replace(/[:.]/g, "-")}`));
  const base = { appliedAt: new Date().toISOString(), snapshot: plan.snapshot, scope: plan.scope, unavailable: plan.unavailable, home };
  const finish = async (report) => {
    // The state is settled either way; a report that cannot be written must not stop Noyau.
    await fs.writeFile(path.join(dataDir, "backup", "restore-report.json"), JSON.stringify(report, null, 2), { mode: 0o600 }).catch(() => {});
    await cancelRestore(dataDir, { finished: true });
    return report;
  };
  const journal = await openJournal(journalFile(dataDir), { step });
  const undo = async (reason) => {
    try {
      await fs.rm(reserve, { force: true });
      await journal.rollback();
    } catch (error) {
      throw new Error(`A restore stopped halfway and today's files could not all be put back (${firstLine(error)}). Noyau does not start on half a state. Free some space or fix the permission, then start it again. Nothing is lost: what was set aside is in ${path.join(dataDir, "backup")}, the list of changes in ${journalFile(dataDir)}.`, { cause: error });
    }
    return finish({ ...base, status: "unchanged", reason, files: 0, repositories: [], failed: [], setAside: null });
  };

  const committed = journal.committed();
  if (committed) return finish(committed.report);
  if (journal.started) return undo("It was interrupted.");

  const repositories = [];
  const failed = [];
  try {
    await checkSpace(plan, staging, dataDir, available);
    await fs.writeFile(reserve, Buffer.alloc(RESERVE));
    await journal.begin();
    // Repositories only gain: a clone where there was none, saved commits in an existing one.
    for (const repo of plan.repos) {
      try { repositories.push(await restoreRepository(repo, repo.bundle && path.join(staging, repo.bundle), { home: plan.home, dataDir, workspaceRoot: plan.workspaceRoot })); }
      catch (error) { failed.push({ path: repo.root, reason: firstLine(error) }); }
    }
    const files = await swap(journal, plan, { dataDir, staging, aside, failed });
    const report = { ...base, status: "restored", files, repositories, failed, setAside: await present(aside) ? aside : null };
    await journal.commit(report);
    return await finish(report);
  } catch (error) {
    if (journal.committed()) throw error;
    return undo(firstLine(error));
  }
}
