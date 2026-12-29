// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The cheap pass that notices something changed, without reading any file: names, sizes and dates, and for a repository
// its branches and status. One unit at a time, within a time budget: what is not reached waits for the next pass.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ENV_PATHS } from "../backup/capture.js";
import { classifyDataEntry, ENGINE_SOURCES, walk } from "../backup/catalogue.js";
import { findRepositories } from "../backup/run.js";

export const BUDGET_MS = 2000;
// After this many files the pass steps aside for a moment, so that it never holds a core.
const BREATHE_EVERY = 250;
const BREATHE_MS = 5;
const BUILD = new Set(["node_modules", "cache", "Cache", ".cache", ".npm", "__pycache__", "tmp", "shell-snapshots", ".git", ".noyau-worktrees", "dist", "build", "target", ".venv", "venv", ".next", ".turbo", "Pods", "DerivedData", ".gradle"]);

/** A child at low priority, so that the pass never competes with an agent. */
const git = (cwd, args) => new Promise((resolve, reject) => {
  const child = execFile("git", ["--no-optional-locks", "-C", cwd, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], { maxBuffer: 16 * 1024 * 1024, timeout: 60_000, windowsHide: true },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
  if (child.pid) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch {}
});

async function folderMark(folder, prune) {
  const hash = crypto.createHash("sha1");
  let count = 0;
  for await (const file of walk(folder, { skip: BUILD, prune, onError: () => {} })) {
    hash.update(`${file.rel}\0${file.size}\0${file.mtimeMs}\n`);
    if (++count % BREATHE_EVERY === 0) await sleep(BREATHE_MS);
  }
  return hash.digest("hex");
}

async function repositoryMark(root) {
  // The .env files: the copy takes the ignored ones, which status never shows. Asking for every untracked one, ignored or
  // not, spares Git a walk of node_modules (four times the cost of status on a project that has one).
  const [refs, status, env] = await Promise.all([git(root, ["for-each-ref", "--format=%(refname) %(objectname)"]), git(root, ["status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all"]),
    git(root, ["ls-files", "--others", "-z", "--", ...ENV_PATHS])]);
  const hash = crypto.createHash("sha1").update(String(refs)).update(String(status));
  // A file already listed as modified changes again without the status moving: its date tells.
  for (const line of String(status).split("\0").slice(1, 2001)) {
    const stat = line.length > 3 ? await fs.lstat(path.join(root, line.slice(3))).catch(() => null) : null;
    if (stat) hash.update(`${stat.size}\0${stat.mtimeMs}\n`);
  }
  // Names, sizes and dates only, of the link itself for a link.
  for (const name of String(env).split("\0").filter(Boolean).slice(0, 2000)) {
    const stat = await fs.lstat(path.join(root, name)).catch(() => null);
    hash.update(`\0${name}\0${stat?.size}\0${stat?.mtimeMs}`);
  }
  return hash.digest("hex");
}

/** What can change, one entry per unit: data folder entries, engine folders, project folders and repositories. */
export async function units({ dataDir, home, projects }) {
  const out = [];
  for (const entry of await fs.readdir(dataDir).catch(() => [])) {
    if (classifyDataEntry(entry) !== "never") out.push({ key: `data:${entry}`, folder: path.join(dataDir, entry) });
  }
  for (const source of ENGINE_SOURCES) out.push({ key: `home:${source.at}`, folder: path.join(home, source.at) });
  const seen = new Set();
  for (const project of projects) {
    if (!project.root) continue;
    const root = path.resolve(project.root);
    // The same folders a backup refuses as too wide.
    if (root === path.parse(root).root || home === root || home.startsWith(`${root}${path.sep}`) || dataDir === root || dataDir.startsWith(`${root}${path.sep}`)) continue;
    const repositories = await findRepositories(root);
    for (const repository of repositories) if (!seen.has(repository)) { seen.add(repository); out.push({ key: `git:${repository}`, repository }); }
    if (!repositories.includes(root)) out.push({ key: `project:${root}`, folder: root, inside: repositories });
  }
  return out;
}

export class ChangeWatch {
  constructor({ list, budgetMs = BUDGET_MS, now = Date.now, clock = () => performance.now() }) {
    this.list = list;
    this.budgetMs = budgetMs;
    this.now = now;
    this.clock = clock;
    /** @type {Map<string, string>} */
    this.marks = new Map();
    /** @type {any[]} */
    this.queue = [];
    this.firstChangeAt = 0;
    this.lastChangeAt = 0;
    /** Counts what the passes record, so that each destination can say what it has already copied. */
    this.seq = 0;
    this.changedAt = 0;
    /** @type {Map<string, { seen: number, moved: number }>} */
    this.repositories = new Map();
  }

  /** One pass. A unit seen for the first time is only remembered. */
  async pass() {
    const started = this.clock();
    if (!this.queue.length) {
      this.queue = await this.list();
      const keys = new Set(this.queue.map((unit) => unit.key));
      for (const key of this.marks.keys()) if (!keys.has(key)) { this.marks.delete(key); this.repositories.delete(key.slice(4)); this.#changed(); }
    }
    let looked = 0, changed = false;
    while (this.queue.length && this.clock() - started < this.budgetMs) {
      const unit = this.queue.shift();
      let mark;
      try { mark = unit.repository ? await repositoryMark(unit.repository) : await folderMark(unit.folder, (full) => unit.inside?.includes(full)); }
      // Unreadable now: the copy itself will name it.
      catch { mark = "unreadable"; }
      looked += 1;
      const before = this.marks.get(unit.key);
      this.marks.set(unit.key, mark);
      if (unit.repository && !this.repositories.has(unit.repository)) this.repositories.set(unit.repository, { seen: ++this.seq, moved: 0 });
      if (before !== undefined && before !== mark) {
        changed = true;
        this.#changed();
        if (unit.repository) this.repositories.get(unit.repository).moved = ++this.seq;
      }
    }
    return { looked, left: this.queue.length, changed, ms: this.clock() - started };
  }

  #changed() {
    this.changedAt = ++this.seq;
    this.lastChangeAt = this.now();
    this.firstChangeAt ||= this.lastChangeAt;
  }

  /** A copy is due once a pass saw nothing new, or ten minutes after the first change. */
  due(passMs) {
    return Boolean(this.firstChangeAt) && (this.now() - this.lastChangeAt >= passMs || this.now() - this.firstChangeAt >= 10 * 60_000);
  }

  /** Something is still being written: better wait for a quiet pass. */
  settling(passMs) { return Boolean(this.firstChangeAt) && !this.due(passMs); }

  /** Changes noticed so far are being copied: the next ones start a new wait. */
  take() {
    this.firstChangeAt = 0;
    this.lastChangeAt = 0;
  }

  /** Repositories not seen to move since `since`, the `seq` when that destination's last good copy started. */
  unchangedSince(since) {
    return new Set([...this.repositories].filter(([, item]) => item.seen <= since && item.moved <= since).map(([root]) => root));
  }
}
