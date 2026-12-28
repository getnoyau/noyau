// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a replaced machine changed after the copy the new one started from. Its files stay where they are; a second
// copy of the changed ones is set aside with the list, so that nothing is lost when this machine takes over again.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { git } from "../backup/capture.js";
import { SECRET_FILE } from "../backup/catalogue.js";
import { collect } from "../backup/run.js";
import { safeEntry } from "../backup/untrusted.js";
import { LIMITS } from "./limits.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

const run = promisify(execFile);
/** Past these, a file or repository is listed without being copied a second time. */
const FILE_BYTES = 100 * 1024 * 1024;
const TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const LISTED = 1000;
const freeBytesOf = async (folder) => { const { bavail, bsize } = await fs.statfs(folder); return bavail * bsize; };

export async function refsOf(root) {
  const { stdout } = await run("git", ["-C", root, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags"], { maxBuffer: 16 * 1024 * 1024 });
  return Object.fromEntries(stdout.split("\n").filter(Boolean).map((line) => [line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))]));
}

/**
 * What is not committed in each working tree of these repositories and was touched since `since`: a commit would be
 * listed by its branch, an edit left in a tree only by its name. A deletion cannot be dated: it is always listed.
 */
async function uncommitted(repositories, since) {
  const found = [], seen = new Set();
  for (const { root } of repositories) {
    const trees = await git(root, ["worktree", "list", "--porcelain"]).then((text) => text.split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice(9)), () => []);
    for (const tree of trees) {
      const real = await fs.realpath(tree).catch(() => null);
      if (!real || seen.has(real)) continue;
      seen.add(real);
      const status = await git(real, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]).catch(() => "");
      for (const record of status.split("\0").filter(Boolean)) {
        const p = record.slice(3), abs = path.join(real, p);
        const stat = await fs.lstat(abs).catch(() => null);
        if (stat && (!stat.isFile() || stat.mtimeMs < since)) continue;
        found.push({ repository: real, p, abs, size: stat?.size || 0, added: /^(\?\?|A)/.test(record), deleted: !stat });
      }
    }
  }
  return found;
}

/** The projects the server lists, or, before it has loaded them, the ones its data names. */
export async function projectsOf(dataDir, projects) {
  const listed = projects();
  if (listed.length) return listed;
  const stored = await readJsonFile(path.join(dataDir, "projects.json"), {});
  return Object.entries(stored).flatMap(([id, project]) => (project?.rootPath ? [{ id, name: project.name, root: project.rootPath }] : []));
}

/** The content list of copy `number`, or the newest older one still kept; "took": what was there at the takeover. */
async function baseline(dataDir, number) {
  if (number === "took") return readJsonFile(path.join(dataDir, "peers", "took.json"), null);
  const folder = path.join(dataDir, "peers", "history");
  const kept = (await fs.readdir(folder).catch(() => [])).map((name) => Number.parseInt(name, 10)).filter(Number.isSafeInteger).sort((a, b) => a - b);
  const chosen = kept.filter((item) => item <= number).at(-1) ?? kept[0];
  return chosen === undefined ? null : readJsonFile(path.join(folder, `${chosen}.json`), null);
}

/**
 * @param {{ dataDir: string, home: string, projects: { id: string, name?: string, root: string }[], number: number | "took",
 *   now?: () => number, freeBytes?: (folder: string) => Promise<number> }} options
 */
export async function keepApart({ dataDir, home, projects, number, now = Date.now, freeBytes = freeBytesOf }) {
  const base = await baseline(dataDir, number);
  // Without any list, what changed cannot be told: the screen says so.
  if (!base) return { known: false, since: null, files: [], count: 0, repositories: [], folder: null };
  const before = new Map(base.files.map(([r, p, size, mtime]) => [`${r}\n${p}`, { size, mtime }]));
  const found = await collect({ dataDir, home, projects });
  const changed = found.items.filter((item) => {
    if (item.k === "secrets" || item.link !== undefined) return false;
    const old = before.get(`${item.r}\n${item.p}`);
    return !old || old.size !== item.size || old.mtime !== item.mtimeMs;
  });
  const folder = path.join(dataDir, "backup", `apart-${new Date(now()).toISOString().replace(/[:.]/g, "-")}`);
  const files = [];
  let total = 0;
  let skipped = 0;
  // The disk keeps the reserve a received copy also leaves it.
  const room = Math.min(TOTAL_BYTES, await freeBytes(dataDir) - LIMITS.freeFloorBytes);
  for (const item of changed) {
    const entry = { r: item.r, p: item.p, size: item.size, kind: item.k, added: !before.has(`${item.r}\n${item.p}`), copied: false };
    if (safeEntry(item.r, item.p) && item.size <= FILE_BYTES && total + item.size <= room) {
      const to = path.join(folder, item.r.replaceAll(":", "-"), item.p);
      await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      entry.copied = await fs.copyFile(item.abs, to).then(() => true, () => false);
      if (entry.copied) total += item.size;
    }
    if (!entry.copied) skipped += 1;
    files.push(entry);
  }
  const trees = [];
  for (const edit of await uncommitted(found.repositories, Date.parse(base.at))) {
    if (!trees.includes(edit.repository)) trees.push(edit.repository);
    const { repository, p, size, added, deleted, abs } = edit;
    const entry = { r: "uncommitted", p, repository, size, kind: "code", added, deleted, copied: false };
    if (!deleted && !SECRET_FILE.test(p) && safeEntry("project", p) && size <= FILE_BYTES && total + size <= room) {
      const to = path.join(folder, "uncommitted", `${trees.indexOf(repository) + 1}-${path.basename(repository)}`, p);
      await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      entry.copied = await fs.copyFile(abs, to).then(() => true, () => false);
      if (entry.copied) total += size;
    }
    // A deletion has nothing to copy: not one left out for lack of room.
    if (!entry.copied && !deleted) skipped += 1;
    files.push(entry);
  }
  const repositories = [];
  for (const repo of base.repos) {
    const refs = await refsOf(repo.root).catch(() => null);
    if (!refs) continue;
    const moved = Object.keys(refs).filter((ref) => repo.refs[ref] !== refs[ref] && /^refs\/(heads|tags)\//.test(ref));
    if (moved.length) repositories.push({ root: repo.root, refs: moved });
  }
  const report = { known: true, since: base.at, files: files.slice(0, LISTED), count: files.length, skipped, repositories, folder: files.some((item) => item.copied) ? folder : null };
  if (files.length && room > 0) {
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    await writeJsonAtomic(path.join(folder, "differences.json"), { ...report, files }, { mode: 0o600 });
  }
  return report;
}
