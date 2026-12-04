// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

// Shared file sorting: an agent moves files to the trash (restorable for 30 days), never deletes directly.
// State per project in <dataDir>/project-files-sort/<project>.json, trash in <dataDir>/project-files-trash/<project>/.
export const TRASH_DAYS = 30;
export const PROTECTED_HOURS = 48;
export const EXPIRE_DAYS = 30;
const STALE_RUN_MS = 6 * 60 * 60 * 1000;
const PROJECT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/;
const TRASH_ID = /^[0-9a-f]{8}$/;
const DAY = 24 * 60 * 60 * 1000;

const text = (value, limit) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "");
const safeName = (name) => {
  const base = path.basename(String(name || ""));
  if (!base || base === "." || base === ".." || base !== String(name)) throw new Error("Invalid file name.");
  return base;
};

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    createReadStream(file).on("error", reject).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex")));
  });
}

async function writeJson(file, value) {
  await writeJsonAtomic(file, value, { newline: false, dirMode: 0o700 });
}

const emptyState = () => ({ status: "idle", agentId: null, startedAt: null, finishedAt: null, summary: "", deleted: [], kept: [], founder: {}, trash: [] });

export class FileSortService {
  constructor({ dataDir, now = () => Date.now() } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.filesRoot = path.join(this.dataDir, "project-files");
    this.now = now;
    this.locks = new Map();
  }

  project(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) throw new Error("Invalid project ID.");
    return {
      files: path.join(this.filesRoot, projectId),
      trash: path.join(this.dataDir, "project-files-trash", projectId),
      state: path.join(this.dataDir, "project-files-sort", `${projectId}.json`),
    };
  }

  async read(projectId) {
    const raw = await readJsonFile(this.project(projectId).state, null).catch(() => null);
    return { ...emptyState(), ...(raw && typeof raw === "object" ? raw : {}) };
  }

  // Writes serialized per project: the agent chains trash moves while the UI polls.
  mutate(projectId, fn) {
    const previous = this.locks.get(projectId) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      const state = await this.read(projectId);
      const result = await fn(state);
      await writeJson(this.project(projectId).state, state);
      return result;
    });
    this.locks.set(projectId, run);
    return run;
  }

  async status(projectId) {
    await this.purge(projectId);
    const state = await this.read(projectId);
    const now = this.now();
    const running = state.status === "running" && now - Date.parse(state.startedAt || 0) < STALE_RUN_MS;
    return {
      status: running ? "running" : state.status === "running" ? "stale" : state.status,
      agentId: state.agentId,
      startedAt: state.startedAt,
      finishedAt: state.finishedAt,
      summary: state.summary,
      deleted: state.deleted,
      kept: state.kept,
      freedBytes: state.deleted.reduce((sum, item) => sum + (item.size || 0), 0),
      trash: state.trash.map((item) => ({ ...item, expiresAt: new Date(Date.parse(item.trashedAt) + TRASH_DAYS * DAY).toISOString() })),
    };
  }

  async markFounder(projectId, name) {
    return this.mutate(projectId, (state) => { state.founder[safeName(name)] = new Date(this.now()).toISOString(); });
  }

  async start(projectId, { agentId = null } = {}) {
    return this.mutate(projectId, (state) => {
      if (state.status === "running" && this.now() - Date.parse(state.startedAt || 0) < STALE_RUN_MS) throw new Error("A sort is already in progress.");
      Object.assign(state, { status: "running", agentId, startedAt: new Date(this.now()).toISOString(), finishedAt: null, summary: "", deleted: [], kept: [] });
    });
  }

  async setAgent(projectId, agentId) {
    return this.mutate(projectId, (state) => { state.agentId = agentId; });
  }

  async scan(projectId) {
    const { files: dir } = this.project(projectId);
    const state = await this.read(projectId);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const file = path.join(dir, entry.name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat) continue;
      const ageHours = Math.floor((this.now() - stat.mtimeMs) / 3600000);
      files.push({
        name: entry.name,
        size: stat.size,
        updatedAt: stat.mtime.toISOString(),
        ageHours,
        sha256: await sha256(file).catch(() => null),
        founder: Boolean(state.founder[entry.name]),
        protected: ageHours < PROTECTED_HOURS,
      });
    }
    const byHash = new Map();
    for (const file of files) if (file.sha256) byHash.set(file.sha256, [...(byHash.get(file.sha256) || []), file.name]);
    for (const file of files) file.duplicates = (byHash.get(file.sha256) || []).filter((name) => name !== file.name);
    return files.sort((a, b) => a.name.localeCompare(b.name));
  }

  async trash(projectId, name, { reason, duplicateOf = null } = {}) {
    const fileName = safeName(name);
    const why = text(reason, 300);
    if (!why) throw new Error("Reason required.");
    const paths = this.project(projectId);
    return this.mutate(projectId, async (state) => {
      const source = path.join(paths.files, fileName);
      const stat = await fs.stat(source).catch(() => null);
      if (!stat?.isFile()) throw new Error(`File not found: ${fileName}`);
      if (this.now() - stat.mtimeMs < PROTECTED_HOURS * 3600000) throw new Error(`${fileName} is less than ${PROTECTED_HOURS} hours old and must be kept.`);
      if (duplicateOf) {
        const twin = path.join(paths.files, safeName(duplicateOf));
        if (twin === source || !(await fs.stat(twin).catch(() => null))?.isFile()) throw new Error(`Reference duplicate not found: ${duplicateOf}`);
        if (await sha256(twin) !== await sha256(source)) throw new Error(`${fileName} is not an exact duplicate of ${duplicateOf}.`);
      } else if (state.founder[fileName]) {
        throw new Error(`${fileName} was uploaded by the founder and can only be deleted if it is an exact duplicate (--duplicate-of).`);
      }
      const id = crypto.randomBytes(4).toString("hex");
      await fs.mkdir(paths.trash, { recursive: true, mode: 0o700 });
      await fs.rename(source, path.join(paths.trash, `${id}-${fileName}`));
      const item = { id, name: fileName, size: stat.size, reason: why, duplicateOf: duplicateOf ? safeName(duplicateOf) : null, founder: Boolean(state.founder[fileName]), trashedAt: new Date(this.now()).toISOString() };
      delete state.founder[fileName];
      state.trash.push(item);
      if (state.status === "running") state.deleted.push(item);
      return item;
    });
  }

  // Deletion requested by a person: restorable trash for TRASH_DAYS, without the agent sorting safeguards.
  async trashByUser(projectId, names) {
    const list = [...new Set((Array.isArray(names) ? names : []).map(String))].slice(0, 500);
    if (!list.length) throw new Error("No files to delete.");
    const paths = this.project(projectId);
    return this.mutate(projectId, async (state) => {
      const trashed = [];
      const failed = [];
      await fs.mkdir(paths.trash, { recursive: true, mode: 0o700 });
      for (const raw of list) {
        try {
          const fileName = safeName(raw);
          const source = path.join(paths.files, fileName);
          const stat = await fs.stat(source).catch(() => null);
          if (!stat?.isFile()) throw new Error(`File not found: ${fileName}`);
          const id = crypto.randomBytes(4).toString("hex");
          await fs.rename(source, path.join(paths.trash, `${id}-${fileName}`));
          const item = { id, name: fileName, size: stat.size, reason: "Deleted manually.", duplicateOf: null, founder: Boolean(state.founder[fileName]), manual: true, trashedAt: new Date(this.now()).toISOString() };
          delete state.founder[fileName];
          state.trash.push(item);
          trashed.push(item);
        } catch (error) {
          failed.push({ name: raw, error: error.message });
        }
      }
      return { trashed, failed, trashDays: TRASH_DAYS };
    });
  }

  async keep(projectId, name, { reason } = {}) {
    const fileName = safeName(name);
    const why = text(reason, 300);
    if (!why) throw new Error("Reason required.");
    return this.mutate(projectId, (state) => {
      if (state.status !== "running") throw new Error("No sort in progress.");
      state.kept = state.kept.filter((item) => item.name !== fileName);
      state.kept.push({ name: fileName, reason: why });
    });
  }

  async finish(projectId, { summary = "" } = {}) {
    return this.mutate(projectId, (state) => {
      if (state.status !== "running") throw new Error("No sort in progress.");
      Object.assign(state, { status: "done", finishedAt: new Date(this.now()).toISOString(), summary: text(summary, 1000) });
      return { agentId: state.agentId, deleted: state.deleted.length };
    });
  }

  async restore(projectId, trashId) {
    if (!TRASH_ID.test(String(trashId || ""))) throw new Error("Invalid trash item.");
    const paths = this.project(projectId);
    return this.mutate(projectId, async (state) => {
      const item = state.trash.find((entry) => entry.id === trashId);
      if (!item) throw new Error("Item not found in trash.");
      await fs.mkdir(paths.files, { recursive: true, mode: 0o700 });
      const ext = path.extname(item.name);
      const stem = path.basename(item.name, ext);
      let name = item.name;
      for (let n = 1; await fs.stat(path.join(paths.files, name)).catch(() => null); n += 1) name = `${stem}_restaure${n > 1 ? n : ""}${ext}`;
      await fs.rename(path.join(paths.trash, `${item.id}-${item.name}`), path.join(paths.files, name));
      state.trash = state.trash.filter((entry) => entry.id !== trashId);
      if (item.founder) state.founder[name] = new Date(this.now()).toISOString();
      // Restored by hand: counts as used, otherwise automatic sorting would send it back right away.
      if (item.auto) { const now = new Date(this.now()); await fs.utimes(path.join(paths.files, name), now, now).catch(() => {}); }
      return { ...item, restoredAs: name };
    });
  }

  async deleteForever(projectId, trashId) {
    if (!TRASH_ID.test(String(trashId || ""))) throw new Error("Invalid trash item.");
    const { trash } = this.project(projectId);
    return this.mutate(projectId, async (state) => {
      const item = state.trash.find((entry) => entry.id === trashId);
      if (!item) throw new Error("Item not found in trash.");
      await fs.rm(path.join(trash, `${item.id}-${item.name}`), { force: true });
      state.trash = state.trash.filter((entry) => entry.id !== trashId);
      return item;
    });
  }

  async emptyTrash(projectId) {
    const { trash } = this.project(projectId);
    return this.mutate(projectId, async (state) => {
      for (const item of state.trash) await fs.rm(path.join(trash, `${item.id}-${item.name}`), { force: true });
      const removed = { count: state.trash.length, size: state.trash.reduce((sum, item) => sum + (item.size || 0), 0) };
      state.trash = [];
      return removed;
    });
  }

  async purge(projectId, report = null) {
    const state = await this.read(projectId);
    const limit = this.now() - TRASH_DAYS * DAY;
    if (!state.trash.some((item) => Date.parse(item.trashedAt) < limit)) return 0;
    const { trash } = this.project(projectId);
    return this.mutate(projectId, async (current) => {
      const expired = current.trash.filter((item) => Date.parse(item.trashedAt) < limit);
      for (const item of expired) {
        const file = path.join(trash, `${item.id}-${safeName(item.name)}`);
        if (!TRASH_ID.test(item.id)) throw new Error("Invalid trash identifier.");
        const stat = await fs.lstat(file).catch((error) => { if (error.code !== "ENOENT") throw error; });
        if (!stat) continue;
        await fs.unlink(file);
        if (report) { report.done++; report.freed += stat.size; }
      }
      current.trash = current.trash.filter((item) => !expired.includes(item));
      return expired.length;
    });
  }

  // Files deposited by agents and unmodified for EXPIRE_DAYS: trash (restorable for TRASH_DAYS).
  // The founder's uploads never leave on their own.
  async expireOld(projectId, days = EXPIRE_DAYS) {
    const { files, trash } = this.project(projectId);
    const limit = this.now() - days * DAY;
    const entries = await fs.readdir(files, { withFileTypes: true }).catch(() => []);
    const old = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const stat = await fs.stat(path.join(files, entry.name)).catch(() => null);
      if (stat && stat.mtimeMs < limit) old.push({ name: entry.name, size: stat.size });
    }
    if (!old.length) return 0;
    return this.mutate(projectId, async (state) => {
      let moved = 0;
      await fs.mkdir(trash, { recursive: true, mode: 0o700 });
      for (const file of old) {
        if (state.founder[file.name]) continue;
        const id = crypto.randomBytes(4).toString("hex");
        try { await fs.rename(path.join(files, file.name), path.join(trash, `${id}-${file.name}`)); } catch { continue; }
        state.trash.push({ id, name: file.name, size: file.size, reason: `Not used for ${days} days: moved to the trash automatically.`, duplicateOf: null, founder: false, auto: true, trashedAt: new Date(this.now()).toISOString() });
        moved += 1;
      }
      return moved;
    });
  }

  async purgeUnindexedTrash(report) {
    const trashRoot = path.join(this.dataDir, "project-files-trash");
    const limit = this.now() - TRASH_DAYS * DAY;
    const dirs = await fs.readdir(trashRoot, { withFileTypes: true }).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
    for (const entry of dirs) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(trashRoot, entry.name);
      const indexed = new Set();
      if (PROJECT_ID.test(entry.name)) {
        const state = await this.read(entry.name).catch(() => emptyState());
        for (const item of state.trash) indexed.add(`${item.id}-${safeName(item.name)}`);
      }
      const files = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const file of files) {
        if (!file.isFile() || indexed.has(file.name)) continue;
        const full = path.join(dir, file.name);
        try {
          const stat = await fs.lstat(full);
          if (stat.isFile() && stat.mtimeMs < limit) {
            await fs.unlink(full);
            report.done += 1;
            report.freed += stat.size;
          }
        } catch (error) {
          if (error.code !== "ENOENT") report.failed += 1;
        }
      }
      const remaining = await fs.readdir(dir).catch(() => ["keep"]);
      if (!remaining.length) await fs.rmdir(dir).catch(() => {});
    }
  }

  async purgeAll({ expire = true } = {}) {
    if (expire) {
      const projects = await fs.readdir(this.filesRoot, { withFileTypes: true }).catch(() => []);
      for (const entry of projects) if (entry.isDirectory() && PROJECT_ID.test(entry.name)) await this.expireOld(entry.name).catch(() => {});
    }
    const dir = path.join(this.dataDir, "project-files-sort");
    const names = await fs.readdir(dir).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
    const report = { done: 0, freed: 0, failed: 0 };
    for (const name of names) if (name.endsWith(".json")) await this.purge(name.slice(0, -5), report).catch(() => { report.failed++; });
    await this.purgeUnindexedTrash(report).catch(() => { report.failed++; });
    return report;
  }
}
