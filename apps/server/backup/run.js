// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// One backup run into an open repository, and the retention that follows it.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applySelection, dataItems, DEFAULT_LIMIT_BYTES, engineItems, folderItems, NOT_COVERED, SECRET_FILE, selection } from "./catalogue.js";
import { captureRepository, copySqlite, ignoredEnvFiles, isRepository, isSqlite, readStable, scrubText } from "./capture.js";
import { CHUNK_BYTES, FORMAT } from "./format.js";
import { folderAccess } from "../platform/protected-folders.js";

export const DELETED_ATTACHMENT_DAYS = 30;
export const RETENTION = { allDays: 2, daily: 14, weekly: 8, monthly: 6 };
const DAY = 86_400_000;
// A category that had at least this many files and lost more than half of them is not a normal day.
const MASS_DROP_FLOOR = 10;

export const keyOf = (entry) => `${entry.r}\0${entry.p}`;
const reasonOf = (error) => error?.code || String(error?.message || error).split("\n")[0].slice(0, 200);
const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);

/** Repositories of a project folder, the folder itself included, without going into dependencies. */
export async function findRepositories(root, depth = 3) {
  if (await isRepository(root)) return [root];
  if (!depth) return [];
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
    .map((entry) => findRepositories(path.join(root, entry.name), depth - 1)));
  return found.flat();
}

/**
 * Everything a backup would look at, before the choice is applied. Project folders that would swallow the machine or
 * Noyau itself are refused by name.
 * @param {{ dataDir: string, home?: string, projects?: { id: string, name?: string, root: string }[], uploadNames?: Record<string, string> }} sources
 */
export async function collect({ dataDir, home = os.homedir(), projects = [], uploadNames = {} }) {
  const errors = [];
  const onError = (at, error) => errors.push({ path: at, reason: reasonOf(error) });
  const items = [...await dataItems(dataDir, { uploadNames, onError }), ...await engineItems(home, { onError })];
  const repositories = [];
  const seen = new Set();
  // Deepest first: a project inside another one keeps its own files.
  const ordered = [...projects].filter((project) => project.root).sort((a, b) => b.root.length - a.root.length);
  for (const project of ordered) {
    const root = path.resolve(project.root);
    if (seen.has(root)) continue;
    if (root === path.parse(root).root || inside(home, root) || inside(dataDir, root)) { errors.push({ path: root, reason: "projectFolderTooWide" }); continue; }
    if (await folderAccess.confirmHeld(root)) { errors.push({ path: root, reason: "folderNotAllowed" }); continue; }
    if (!(await fs.stat(root).catch(() => null))) continue;
    const repos = await findRepositories(root);
    for (const [index, repo] of repos.entries()) if (![...repositories].some((other) => other.root === repo)) repositories.push({ projectId: project.id, key: `git:${project.id}:${index}`, root: repo });
    if (!repos.includes(root)) items.push(...await folderItems(project.id, root, { exclude: [...repos, ...seen, dataDir], onError }));
    seen.add(root);
  }
  return { items, repositories, errors };
}

async function storeBuffer(repository, buffer, single) {
  const chunks = [];
  for (let at = 0; at < buffer.length; at += CHUNK_BYTES) chunks.push(await repository.add(buffer.subarray(at, at + CHUNK_BYTES), { single }));
  return chunks;
}

const reusable = (repository, before, item, single) => before && !before.d && before.s === item.size && before.m === item.mtimeMs
  && before.c?.every((id) => repository.has(id, single));

/**
 * @param {import("./repository.js").Repository} repository
 * @param {{ dataDir: string, home?: string, workspaceRoot?: string, projects?: { id: string, name?: string, root: string }[],
 *   uploadNames?: Record<string, string>, choice?: any, previous?: any, forget?: string[], suspended?: boolean,
 *   workDir?: string, now?: () => Date, flush?: () => Promise<any>, afterChunk?: (item: any) => any, onProgress?: (done: number, total: number) => void,
 *   skip?: (item: any) => string | null, unchanged?: Set<string>, pace?: () => Promise<any>, extra?: object }} options
 * `skip` names why an item stays on this machine. `unchanged` holds the roots of repositories to carry over from
 * `previous` without bundling them again. `pace` is awaited between items. `extra` is written in the manifest.
 */
export async function runBackup(repository, { dataDir, home = os.homedir(), workspaceRoot = "", projects = [], uploadNames = {}, choice = {}, previous = null, forget = [], suspended = false, workDir = path.join(dataDir, "backup", "work"), now = () => new Date(), flush, afterChunk, onProgress, skip = () => null, unchanged = new Set(), pace, extra = {} }) {
  const encrypted = repository.info.encrypted;
  const chosen = selection(choice, encrypted);
  const startedAt = now();
  await flush?.();
  await fs.rm(workDir, { recursive: true, force: true });
  await fs.mkdir(workDir, { recursive: true, mode: 0o700 });
  const found = await collect({ dataDir, home, projects, uploadNames });
  const stays = found.items.map((item) => ({ item, reason: skip(item) })).filter((entry) => entry.reason);
  const left = new Set(stays.map((entry) => entry.item));
  const selected = applySelection(found.items.filter((item) => !left.has(item)), chosen, encrypted);
  const { included } = selected;
  /** @type {{ r?: string, p?: string, path?: string, reason: string }[]} */
  const failed = found.errors.map((error) => ({ ...error }));
  /** @type {{ r: string, p: string, name?: string, size: number, k: string, reason: string, env?: boolean }[]} */
  const excluded = [...selected.excluded, ...stays.map(({ item, reason }) => ({ r: item.r, p: item.p, name: item.name, size: item.size, k: item.k, reason }))];
  const before = new Map((previous?.files || []).map((entry) => [keyOf(entry), entry]));
  const files = [];
  const repos = [];

  // Noyau's own state is read first, in seconds: what it points to (logs, attachments) only grows afterwards.
  const isState = (item) => item.r === "data" && (item.k === "core" || item.k === "secrets") && item.p.endsWith(".json") && item.size <= CHUNK_BYTES;
  const state = new Map();
  for (const item of included.filter(isState)) {
    state.set(item, await fs.readFile(item.abs).then((bytes) => ({ bytes }), (error) => ({ error })));
  }

  const addFile = async (item) => {
    const single = item.k === "attachments";
    const entry = { r: item.r, p: item.p, s: item.size, m: item.mtimeMs, o: item.mode, k: item.k, ...(single ? { b: 1 } : {}), ...(item.sensitive ? { x: 1 } : {}) };
    if (item.link !== undefined) return files.push({ ...entry, s: 0, l: item.link, c: [] });
    const known = before.get(keyOf(item));
    const scrub = !encrypted && item.r === "data" && item.k === "core" && /\.jsonl?$/.test(item.p);
    const database = await isSqlite(item.abs);
    // A database may change in its journal without its own date moving.
    if (!database && !scrub && reusable(repository, known, item, single)) return files.push({ ...entry, c: known.c });
    if (scrub) {
      const read = state.get(item);
      if (read?.error) throw read.error;
      const buffer = Buffer.from(scrubText((read?.bytes || await fs.readFile(item.abs)).toString("utf8"), item.p));
      return files.push({ ...entry, s: buffer.length, c: await storeBuffer(repository, buffer, single) });
    }
    if (state.has(item)) {
      const { bytes, error } = state.get(item);
      if (error) throw error;
      return files.push({ ...entry, s: bytes.length, c: await storeBuffer(repository, bytes, single) });
    }
    let source = item.abs;
    if (database) {
      source = path.join(workDir, "database.copy");
      await copySqlite(item.abs, source);
    }
    const read = await readStable(source, (chunk) => repository.add(chunk, { single }), { afterChunk: afterChunk && (() => afterChunk(item)) });
    return files.push({ ...entry, s: read.size, m: database ? item.mtimeMs : read.mtimeMs, c: read.chunks });
  };

  let done = 0;
  for (const item of included) {
    onProgress?.(done++, included.length);
    await pace?.();
    try { await addFile(item); }
    catch (error) {
      // Deleted between the listing and the read: it is simply not there any more.
      if (error.code !== "ENOENT") failed.push({ r: item.r, p: item.p, reason: reasonOf(error) });
    }
  }

  if (chosen.has("code")) {
    for (const [index, repo] of found.repositories.entries()) {
      try {
        await pace?.();
        // Nothing moved since the last run: its bundle is still the right one.
        const carried = unchanged.has(repo.root) && previous?.repos?.find((item) => item.root === repo.root);
        const kept = carried ? previous.files.filter((entry) => entry.r === carried.key) : [];
        let envFiles;
        if (carried && kept.every((entry) => entry.c.every((id) => repository.has(id)))) {
          // Ignored files move without Git noticing: listed and read again, never carried over.
          envFiles = await ignoredEnvFiles(repo.root);
          const relisted = new Set(envFiles.map((name) => path.join(repo.root, name)));
          files.push(...kept.map((entry) => ({ ...entry, r: repo.key })));
          repos.push({ ...carried, projectId: repo.projectId, key: repo.key });
          excluded.push(...previous.excluded.filter((item) => item.r === carried.key && !item.env && !relisted.has(item.p)).map((item) => ({ ...item, r: repo.key })));
        } else {
          const captured = await captureRepository(repo.root, path.join(workDir, `repo-${index}.bundle`), { limit: chosen.limit, secret: chosen.has("secrets") ? undefined : (file) => SECRET_FILE.test(file) });
          if (captured.bundle) {
            const read = await readStable(captured.bundle, (chunk) => repository.add(chunk));
            files.push({ r: repo.key, p: "bundle", s: read.size, m: 0, o: 0o600, k: "code", c: read.chunks });
            await fs.rm(captured.bundle, { force: true });
          }
          repos.push({ projectId: repo.projectId, key: repo.key, bundle: Boolean(captured.bundle), ...captured.meta });
          excluded.push(...captured.excluded.map((item) => ({ r: repo.key, p: item.p, size: item.size, k: item.reason === "needsEncryption" ? "secrets" : "code", reason: item.reason })));
          envFiles = captured.envFiles;
        }
        // Ignored .env files: not code, and only an encrypted backup may hold them.
        for (const name of envFiles) {
          const abs = path.join(repo.root, name);
          const stat = await fs.lstat(abs).catch(() => null);
          // Never followed: it may lead anywhere. Said, so that nobody counts on its copy.
          const reason = stat?.isSymbolicLink() ? "envLink" : chosen.has("secrets") ? "" : "needsEncryption";
          if (reason) { excluded.push({ r: repo.key, p: abs, k: "secrets", size: 0, reason, env: true }); continue; }
          if (stat?.isFile()) await addFile({ r: `repo:${repo.key.slice(4)}`, p: name, abs, size: stat.size, mtimeMs: stat.mtimeMs, mode: stat.mode & 0o777, k: "secrets" });
        }
      } catch (error) {
        failed.push({ r: repo.key, p: repo.root, reason: reasonOf(error) });
      }
    }
  }

  // A category that lost most of its files (broken disk, mass deletion) stops every removal until a person confirms.
  const count = (entries, name) => entries.filter((entry) => entry.k === name && !entry.d).length;
  const drops = [];
  if (previous) {
    for (const name of ["core", "conversations", "attachments", "projectFiles", "code", "secrets"]) {
      const was = count(previous.files, name), is = count(files, name) + excluded.filter((item) => item.k === name).length;
      if (chosen.has(name) && was >= MASS_DROP_FLOOR && is < was / 2) drops.push({ category: name, before: was, after: is });
    }
  }
  const hold = suspended || drops.length > 0;

  // Attachments deleted on the machine stay 30 days; sensitive ones leave at once. "Deleted" means really gone: a file
  // that could not be read, or was left out by the choice, is still there.
  const present = new Set(found.items.map(keyOf));
  const unread = (entry) => found.errors.some((error) => inside(path.join(dataDir, entry.p), error.path));
  const failedKeys = new Set(failed.map((item) => `${item.r}\0${item.p}`));
  const removed = [];
  for (const entry of before.values()) {
    if (entry.k !== "attachments") continue;
    const key = keyOf(entry);
    if (forget.includes(entry.p)) { removed.push(entry); continue; }
    if (present.has(key)) { if (failedKeys.has(key)) files.push(entry); continue; }
    if (unread(entry)) { files.push(entry); continue; }
    const deletedAt = entry.d || startedAt.toISOString();
    if (!hold && (entry.x || startedAt.getTime() - Date.parse(deletedAt) >= DELETED_ATTACHMENT_DAYS * DAY)) removed.push(entry);
    else files.push({ ...entry, d: deletedAt });
  }
  const kept = forget.length ? files.filter((entry) => entry.k !== "attachments" || !forget.includes(entry.p)) : files;
  if (forget.length) removed.push(...files.filter((entry) => !kept.includes(entry)));
  // Older versions may hold what the latest no longer lists (attachments left out since): asked to be forgotten, it
  // leaves them too. A content another attachment shares stays.
  const shared = [];
  if (forget.length) {
    const older = (await repository.readAll()).snapshots.flatMap(({ manifest }) => manifest.files.filter((entry) => entry.k === "attachments"));
    const gone = new Set(removed.map((entry) => entry.p));
    for (const entry of older) {
      if (forget.includes(entry.p)) removed.push(entry);
      else if (!gone.has(entry.p)) shared.push(entry);
    }
  }

  const manifest = {
    format: FORMAT,
    createdAt: startedAt.toISOString(),
    host: { platform: process.platform, name: os.hostname(), home, dataDir, workspaceRoot },
    choice: { option: choice.option || "everything", custom: choice.custom || null, limitBytes: choice.limitBytes || DEFAULT_LIMIT_BYTES, encrypted },
    status: failed.length ? "incomplete" : "complete",
    projects: projects.map(({ id, name, root }) => ({ id, name, root })),
    repos, files: kept, excluded, failed, drops, notCovered: NOT_COVERED, ...extra,
  };
  const name = await repository.writeSnapshot(manifest);
  const bad = await repository.check();
  if (bad.length) {
    await repository.deleteSnapshot(name);
    throw Object.assign(new Error(`The destination did not return what was written (${bad.length} damaged part${bad.length > 1 ? "s" : ""}).`), { code: "damaged" });
  }
  if (removed.length) {
    const still = new Set([...kept.filter((entry) => entry.b), ...shared].flatMap((entry) => entry.c));
    await repository.removeBlobs(removed.flatMap((entry) => entry.c).filter((id) => !still.has(id)));
  }
  await fs.rm(workDir, { recursive: true, force: true });
  const bytes = kept.reduce((sum, entry) => sum + entry.s, 0);
  return { name, manifest, drops, summary: { status: manifest.status, files: kept.length, bytes, written: repository.bytesWritten, failed: failed.length, excluded: excluded.length } };
}

const bucket = (date, kind) => (kind === "hourly" ? date.toISOString().slice(0, 13) : kind === "daily" ? date.toISOString().slice(0, 10) : kind === "weekly" ? String(Math.floor((date.getTime() / DAY + 3) / 7)) : date.toISOString().slice(0, 7));

/**
 * Snapshots to keep: every one of the last days, then one per day, week and month. The newest complete one stays.
 * @param {{ name: string, createdAt: string, status: string }[]} snapshots
 * @param {Date} [now]
 * @param {{ allDays: number, daily: number, weekly: number, monthly: number, latest?: number, hourly?: number }} [rules]
 */
export function retained(snapshots, now = new Date(), rules = RETENTION) {
  const sorted = [...snapshots].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const keep = new Set();
  for (const snapshot of sorted) if (now.getTime() - Date.parse(snapshot.createdAt) <= rules.allDays * DAY) keep.add(snapshot.name);
  for (const snapshot of sorted.slice(0, rules.latest || 0)) keep.add(snapshot.name);
  for (const kind of /** @type {const} */ (["hourly", "daily", "weekly", "monthly"])) {
    const seen = new Set();
    for (const snapshot of sorted) {
      const id = bucket(new Date(snapshot.createdAt), kind);
      if (seen.has(id) || seen.size >= (rules[kind] || 0)) continue;
      seen.add(id);
      keep.add(snapshot.name);
    }
  }
  const good = sorted.find((snapshot) => snapshot.status === "complete");
  if (good) keep.add(good.name);
  if (sorted[0]) keep.add(sorted[0].name);
  return keep;
}

/** Removes the snapshots retention no longer keeps, then the data only they used. */
export async function prune(repository, { now = new Date(), rules = RETENTION } = {}) {
  const { snapshots, damaged } = await repository.readAll();
  // Only with another that reads: it shows the key is the right one.
  if (snapshots.length) for (const name of damaged) await repository.setSnapshotAside(name, now);
  const keep = retained(snapshots.map(({ name, manifest }) => ({ name, createdAt: manifest.createdAt, status: manifest.status })), now, rules);
  const live = new Set(), liveBlobs = new Set();
  let removed = 0;
  for (const { name, manifest } of snapshots) {
    if (!keep.has(name)) { await repository.deleteSnapshot(name); removed += 1; continue; }
    for (const entry of manifest.files) for (const id of entry.c) (entry.b ? liveBlobs : live).add(id);
  }
  // While a damaged version waits, nothing is freed: putting it back must give all of it.
  if (removed && !await repository.keepsForDamaged(now)) await repository.collect(live, liveBlobs);
  return { removed, damaged: snapshots.length ? damaged.length : 0 };
}
