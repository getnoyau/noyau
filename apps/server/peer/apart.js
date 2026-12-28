// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// What a replaced machine changed after the copy the new one started from. Its files stay where they are; a second
// copy of the changed ones is set aside with the list, so that nothing is lost when this machine takes over again.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { collect } from "../backup/run.js";
import { safeEntry } from "../backup/untrusted.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

const run = promisify(execFile);
/** Past these, a file or repository is listed without being copied a second time. */
const FILE_BYTES = 100 * 1024 * 1024;
const TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const LISTED = 1000;

async function refsOf(root) {
  const { stdout } = await run("git", ["-C", root, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags"], { maxBuffer: 16 * 1024 * 1024 });
  return Object.fromEntries(stdout.split("\n").filter(Boolean).map((line) => [line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))]));
}

/** The content list of copy `number`, or the newest older one still kept. */
async function baseline(dataDir, number) {
  const folder = path.join(dataDir, "peers", "history");
  const kept = (await fs.readdir(folder).catch(() => [])).map((name) => Number.parseInt(name, 10)).filter(Number.isSafeInteger).sort((a, b) => a - b);
  const chosen = kept.filter((item) => item <= number).at(-1) ?? kept[0];
  return chosen === undefined ? null : readJsonFile(path.join(folder, `${chosen}.json`), null);
}

/**
 * @param {{ dataDir: string, home: string, projects: { id: string, name?: string, root: string }[], number: number, now?: () => number }} options
 */
export async function keepApart({ dataDir, home, projects, number, now = Date.now }) {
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
  for (const item of changed) {
    const entry = { r: item.r, p: item.p, size: item.size, kind: item.k, added: !before.has(`${item.r}\n${item.p}`), copied: false };
    if (safeEntry(item.r, item.p) && item.size <= FILE_BYTES && total + item.size <= TOTAL_BYTES) {
      const to = path.join(folder, item.r.replaceAll(":", "-"), item.p);
      await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      entry.copied = await fs.copyFile(item.abs, to).then(() => true, () => false);
      if (entry.copied) total += item.size;
    }
    files.push(entry);
  }
  const repositories = [];
  for (const repo of base.repos) {
    const refs = await refsOf(repo.root).catch(() => null);
    if (!refs) continue;
    const moved = Object.keys(refs).filter((ref) => repo.refs[ref] !== refs[ref] && /^refs\/(heads|tags)\//.test(ref));
    if (moved.length) repositories.push({ root: repo.root, refs: moved });
  }
  const report = { known: true, since: base.at, files: files.slice(0, LISTED), count: files.length, repositories, folder: files.length ? folder : null };
  if (files.length) await writeJsonAtomic(path.join(folder, "differences.json"), { ...report, files }, { mode: 0o600 });
  return report;
}
