// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A backup repository in a store: a folder (disk, external drive, mounted NAS) or, later, a paired Noyau. Every object
// is written once, whole or not at all, and never modified: that is all a SMB mount or a network store has to support.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { backupError, createCodec, FORMAT, unwrapKey, wrapKey } from "./format.js";

const PACK_BYTES = 16 * 1024 * 1024;
const LOCK_STALE_MS = 10 * 60_000;
const DAMAGED_KEEP_MS = 30 * 86_400_000;
const missing = (error) => { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; return null; };

export class FolderStore {
  constructor(root) { this.root = root; }
  file(name) { return path.join(this.root, ...name.split("/")); }
  async put(name, bytes) {
    const file = this.file(name);
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const part = `${file}.part`;
    const handle = await fs.open(part, "w", 0o600);
    try {
      await handle.writeFile(bytes);
      // Some SMB mounts refuse fsync; the read-back check after the run covers them.
      await handle.sync().catch(() => {});
    } finally { await handle.close(); }
    await fs.rename(part, file);
  }
  async get(name) { return fs.readFile(this.file(name)).catch(missing); }
  async range(name, offset, length) {
    const handle = await fs.open(this.file(name), "r").catch(missing);
    if (!handle) return null;
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return bytesRead === length ? buffer : null;
    } finally { await handle.close(); }
  }
  async list(dir) {
    const entries = await fs.readdir(this.file(dir), { withFileTypes: true }).catch(missing);
    return (entries || []).filter((entry) => !entry.name.endsWith(".part")).map((entry) => entry.name).sort();
  }
  async delete(name) { await fs.rm(this.file(name), { force: true }); }
  /** Moves an object, its bytes untouched, and dates it from `now`. */
  async move(from, to, now = new Date()) {
    const target = this.file(to);
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fs.rename(this.file(from), target);
    // Some network disks refuse.
    await fs.utimes(target, now, now).catch(() => {});
  }
  /** When the object was written or moved, in milliseconds, or null. */
  async modified(name) { return (await fs.stat(this.file(name)).catch(missing))?.mtimeMs ?? null; }

  /** One writer at a time. Returns the function that releases the lock. */
  async lock({ now = Date.now } = {}) {
    const file = this.file("lock");
    const owner = JSON.stringify({ pid: process.pid, host: os.hostname(), token: crypto.randomUUID() });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await fs.writeFile(file, owner, { flag: "wx", mode: 0o600 });
        const beat = setInterval(() => { const time = new Date(); fs.utimes(file, time, time).catch(() => {}); }, 30_000);
        beat.unref();
        return async () => { clearInterval(beat); if ((await fs.readFile(file, "utf8").catch(missing)) === owner) await fs.rm(file, { force: true }); };
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const held = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
        const stat = await fs.stat(file).catch(missing);
        let dead = !stat || now() - stat.mtimeMs > LOCK_STALE_MS;
        if (!dead && held?.host === os.hostname() && held.pid !== process.pid) {
          try { process.kill(held.pid, 0); } catch (failure) { dead = failure.code === "ESRCH"; }
        }
        if (!dead) break;
        await fs.rm(file, { force: true });
      }
    }
    throw backupError("busy", "Another backup or restore is using this folder.", 409);
  }
}

/**
 * @typedef {object} Store Object names are relative, with "/". `get` and `range` answer null for what is not there.
 * @property {(name: string, bytes: Buffer | string) => Promise<void>} put
 * @property {(name: string) => Promise<Buffer | null>} get
 * @property {(name: string, offset: number, length: number) => Promise<Buffer | null>} range
 * @property {(dir: string) => Promise<string[]>} list
 * @property {(name: string) => Promise<void>} delete
 * @property {(from: string, to: string, now?: Date) => Promise<void>} move
 * @property {(name: string) => Promise<number | null>} modified
 * @property {(options?: { now?: () => number }) => Promise<() => Promise<void>>} lock
 * @property {(names?: string[] | null) => Promise<string[]>} [verify]
 * @property {(name: string) => boolean} [listed] Whether `verify` can tell this object is intact.
 * @property {(name: string) => Promise<void>} [enlist] Takes the bytes held now as the reference.
 * @property {Set<string>} [written]
 */

/** A folder path or a store: callers that only know folders keep passing the path. @returns {Store} */
const storeOf = (where) => (typeof where === "string" ? new FolderStore(where) : where);

/** Where the repository of one Noyau lives inside the destination chosen by the person. */
export const repositoryPath = (destination, instanceId) => path.join(destination, "noyau-backup", String(instanceId).replace(/[^\w-]/g, "_"));

const shard = (folder, id) => `${folder}/${id.slice(0, 2)}/${id}`;

export class Repository {
  /** @param {Store} store */
  constructor(store, info, key) {
    this.store = store;
    this.info = info;
    this.key = key;
    this.codec = createCodec(key, info.repositoryId);
    /** @type {Map<string, { pack: string, offset: number, length: number }>} */
    this.index = new Map();
    this.blobs = new Set();
    this.pending = [];
    this.pendingBytes = 0;
    this.pendingIds = new Set();
    this.newIds = new Set();
    this.bytesWritten = 0;
  }

  /** @param {string | Store} where */
  static async describe(where) {
    const bytes = await storeOf(where).get("repo.json");
    return bytes ? JSON.parse(bytes.toString("utf8")) : null;
  }

  /** `key` is the repository key kept on the machine; `recoveryKey` is what a person types on another one. */
  static async create(where, { key = null, recoveryKey = null, now = new Date() } = {}) {
    const store = storeOf(where);
    if (await store.get("repo.json")) throw backupError("exists", "A backup already exists here.", 409);
    const info = { format: FORMAT, repositoryId: crypto.randomUUID(), createdAt: now.toISOString(), encrypted: Boolean(key), wrapped: null };
    if (key) {
      if (!recoveryKey) throw backupError("no-recovery-key", "An encrypted backup needs a recovery key.");
      info.wrapped = wrapKey(recoveryKey, info.repositoryId, key);
    }
    await store.put("repo.json", JSON.stringify(info, null, 2));
    return new Repository(store, info, key);
  }

  static async open(where, { key = null, recoveryKey = null } = {}) {
    const store = storeOf(where);
    const info = await Repository.describe(store);
    if (!info) throw backupError("not-found", "No Noyau backup in this folder.", 404);
    if (info.format > FORMAT) throw backupError("newer", "This backup was made by a newer Noyau. Update this one first.", 409);
    let secret = null;
    if (info.encrypted) {
      if (recoveryKey) secret = unwrapKey(recoveryKey, info.repositoryId, info.wrapped);
      else if (key) secret = key;
      else throw backupError("needs-key", "This backup is encrypted: type its recovery key.", 401);
    }
    const repository = new Repository(store, info, secret);
    await repository.loadIndex();
    // The kept key of another repository must not pass for this one.
    if (info.encrypted && !recoveryKey) {
      const { snapshots, damaged } = await repository.readAll({ first: true });
      if (!snapshots.length && damaged.length) throw backupError("wrong-key", "The key kept on this machine does not open this backup.");
    }
    return repository;
  }

  async rewrap(recoveryKey) {
    this.info = { ...this.info, wrapped: wrapKey(recoveryKey, this.info.repositoryId, this.key) };
    await this.store.put("repo.json", JSON.stringify(this.info, null, 2));
  }

  async loadIndex() {
    this.index.clear();
    this.blobs.clear();
    for (const pack of await this.store.list("index")) {
      const rows = JSON.parse((await this.codec.open(await this.store.get(`index/${pack}`), `index:${pack}`)).toString("utf8"));
      for (const [id, offset, length] of rows) this.index.set(id, { pack, offset, length });
    }
    for (const folder of await this.store.list("blobs")) for (const id of await this.store.list(`blobs/${folder}`)) this.blobs.add(id);
  }

  has(id, single = false) { return single ? this.blobs.has(id) : this.index.has(id) || this.pendingIds.has(id); }

  /**
   * Stores a chunk once and returns its id. `single` gives it a file of its own, so it can be removed for good
   * without rewriting anything else (attachments).
   * @param {Buffer} plain
   */
  async add(plain, { single = false } = {}) {
    const id = this.codec.id(plain, single ? "single" : "");
    if (this.has(id, single)) return id;
    const box = await this.codec.seal(plain, `chunk:${id}`);
    this.newIds.add(id);
    if (single) {
      await this.store.put(shard("blobs", id), box);
      this.blobs.add(id);
      this.bytesWritten += box.length;
      return id;
    }
    this.pending.push({ id, box });
    this.pendingIds.add(id);
    this.pendingBytes += box.length;
    if (this.pendingBytes >= PACK_BYTES) await this.flush();
    return id;
  }

  async flush() {
    if (!this.pending.length) return;
    const entries = this.pending;
    this.pending = [];
    this.pendingBytes = 0;
    const pack = crypto.randomBytes(16).toString("hex");
    let offset = 0;
    const rows = entries.map(({ id, box }) => { const row = [id, offset, box.length]; offset += box.length; return row; });
    await this.store.put(shard("packs", pack), Buffer.concat(entries.map((entry) => entry.box)));
    await this.store.put(`index/${pack}`, await this.codec.seal(Buffer.from(JSON.stringify(rows)), `index:${pack}`));
    for (const [id, at, length] of rows) { this.index.set(id, { pack, offset: at, length }); this.pendingIds.delete(id); }
    this.bytesWritten += offset;
  }

  /** The chunk, checked against its id, or null when the repository does not hold it (any more). */
  async read(id, single = false) {
    // An id names a file: one from a crafted manifest must not name another.
    if (!/^[0-9a-f]+$/.test(id)) return null;
    const at = single ? null : this.index.get(id);
    if (!single && !at) return null;
    const box = single ? await this.store.get(shard("blobs", id)) : await this.store.range(shard("packs", at.pack), at.offset, at.length);
    if (!box) return null;
    const plain = await this.codec.open(box, `chunk:${id}`);
    if (this.codec.id(plain, single ? "single" : "") !== id) throw backupError("damaged", "A part of this backup is damaged or was changed.");
    return plain;
  }

  /** Written last: until then nothing of this run counts, and the previous snapshots are untouched. */
  async writeSnapshot(manifest) {
    await this.flush();
    const name = `${await this.snapshotStamp(manifest.createdAt)}-${crypto.randomBytes(3).toString("hex")}`;
    await this.store.put(`snapshots/${name}`, await this.codec.seal(Buffer.from(JSON.stringify(manifest)), `snapshot:${name}`));
    return name;
  }

  // Names sort as the versions were written, also within one second: the milliseconds follow the second, and a later
  // version of the same second always gets a higher number. Names written before this (no number) sort first.
  async snapshotStamp(createdAt) {
    const second = createdAt.replace(/[-:]/g, "").replace(/\.\d+/, "");
    let part = Number(/\.(\d{3})/.exec(createdAt)?.[1] || 0);
    for (const name of await this.listSnapshots()) {
      const taken = name.startsWith(second) && /^(\d{4})-/.exec(name.slice(second.length));
      if (taken) part = Math.max(part, Number(taken[1]) + 1);
    }
    return `${second}${String(part).padStart(4, "0")}`;
  }

  async listSnapshots() { return this.store.list("snapshots"); }

  async readSnapshot(name) {
    if (!/^[\w-]+$/.test(String(name))) throw backupError("not-found", "Unknown backup.", 404);
    const box = await this.store.get(`snapshots/${name}`);
    if (!box) throw backupError("not-found", "Unknown backup.", 404);
    return JSON.parse((await this.codec.open(box, `snapshot:${name}`)).toString("utf8"));
  }

  /**
   * Every snapshot that reads, oldest first, and the names of those whose content is damaged. A disk that fails to
   * answer is not damage: that error is thrown. `first` stops at one that reads, newest first.
   */
  async readAll({ first = false } = {}) {
    const snapshots = [];
    const damaged = [];
    const names = await this.listSnapshots();
    for (const name of first ? names.reverse() : names) {
      try { snapshots.push({ name, manifest: await this.readSnapshot(name) }); }
      catch (error) {
        if (error.code && error.code !== "damaged") throw error;
        damaged.push(name);
      }
      if (first && snapshots.length) break;
    }
    return { snapshots, damaged };
  }

  /** Moves a damaged snapshot out of the way of the next runs, its bytes untouched: the damage may have been in the reading. */
  async setSnapshotAside(name, now = new Date()) {
    // Its date says since when it waits.
    await this.store.move(`snapshots/${name}`, `damaged/${name}`, now);
  }

  /** Whether a snapshot was set aside recently enough that the data it used must still be there. */
  async keepsForDamaged(now = new Date()) {
    for (const name of await this.store.list("damaged")) {
      const at = await this.store.modified(`damaged/${name}`);
      if (at !== null && now.getTime() - at < DAMAGED_KEEP_MS) return true;
    }
    return false;
  }

  async deleteSnapshot(name) { await this.store.delete(`snapshots/${name}`); }

  async removeBlobs(ids) {
    for (const id of ids) {
      await this.store.delete(shard("blobs", id));
      this.blobs.delete(id);
    }
  }

  /**
   * Frees what no snapshot uses: dead packs go, packs mostly dead are rewritten. `live` holds every chunk id and
   * `liveBlobs` every single-blob id still referenced.
   */
  async collect(live, liveBlobs) {
    const packs = new Map();
    for (const [id, at] of this.index) {
      const pack = packs.get(at.pack) || { total: 0, live: 0, ids: [] };
      pack.total += at.length;
      if (live.has(id)) { pack.live += at.length; pack.ids.push(id); }
      packs.set(at.pack, pack);
    }
    // Packs left by an interrupted run have no index: nothing can point to them.
    for (const folder of await this.store.list("packs")) {
      for (const name of await this.store.list(`packs/${folder}`)) {
        if (packs.has(name)) continue;
        // Index first: one left behind would say the chunks of a deleted pack are there.
        await this.store.delete(`index/${name}`);
        await this.store.delete(`packs/${folder}/${name}`);
      }
    }
    for (const [name, pack] of packs) {
      if (pack.live >= pack.total / 2 && pack.live) continue;
      const moved = [];
      for (const id of pack.ids) moved.push({ id, plain: await this.read(id) });
      for (const [id, at] of this.index) if (at.pack === name) this.index.delete(id);
      for (const { plain } of moved) await this.add(plain);
      await this.flush();
      await this.store.delete(`index/${name}`);
      await this.store.delete(shard("packs", name));
    }
    await this.removeBlobs([...this.blobs].filter((id) => !liveBlobs.has(id)));
  }

  /**
   * Reads back from the destination what this run wrote (or everything), and returns what does not match. A store across
   * a network (`verify`) re-reads its own disk and sends hashes; `complete` downloads and decrypts all the same.
   */
  async check({ all = false, complete = false } = {}) {
    if (this.store.verify && !complete) return this.checkByHash({ all });
    const bad = [];
    const ids = all ? [...this.index.keys()] : [...this.newIds].filter((id) => this.index.has(id));
    for (const id of ids) if (!(await this.read(id).catch(() => null))) bad.push(id);
    for (const id of all ? this.blobs : [...this.newIds].filter((item) => this.blobs.has(item))) if (!(await this.read(id, true).catch(() => null))) bad.push(id);
    return bad;
  }

  /** Hashes of what the store holds; the full check also decrypts every manifest and a random sample of the data. */
  async checkByHash({ all = false, sample = 50 } = {}) {
    const bad = await this.store.verify(all ? null : [...this.store.written]);
    if (!all) return bad;
    bad.push(...await this.checkUnlisted());
    bad.push(...(await this.readAll()).damaged.map((name) => `snapshots/${name}`));
    const pick = (ids, count) => ids.map((id) => ({ id, order: crypto.randomInt(2 ** 30) })).sort((a, b) => a.order - b.order).slice(0, count).map((item) => item.id);
    for (const id of pick([...this.index.keys()], sample)) if (!(await this.read(id).catch(() => null))) bad.push(id);
    for (const id of pick([...this.blobs], Math.ceil(sample / 5))) if (!(await this.read(id, true).catch(() => null))) bad.push(id);
    return bad;
  }

  /**
   * Indexed packs and blobs the store holds no hash for (a sender killed mid-copy): downloaded and decrypted, then listed.
   * Without this, a lost list of hashes would pass as verified.
   */
  async checkUnlisted() {
    if (!this.store.listed) return [];
    const bad = [];
    const packs = new Map();
    for (const [id, at] of this.index) if (!this.store.listed(shard("packs", at.pack))) packs.set(at.pack, [...(packs.get(at.pack) || []), id]);
    const names = [...[...packs].map(([pack, ids]) => ({ name: shard("packs", pack), ids, single: false })),
      ...[...this.blobs].filter((id) => !this.store.listed(shard("blobs", id))).map((id) => ({ name: shard("blobs", id), ids: [id], single: true }))];
    for (const { name, ids, single } of names) {
      let good = true;
      for (const id of ids) if (!(await this.read(id, single).catch(() => null))) { bad.push(id); good = false; }
      if (good) await this.store.enlist(name);
    }
    return bad;
  }

  /**
   * Drops what a check found damaged, so that the next run sends it again: a damaged snapshot is set aside, a damaged
   * pack is rewritten without its bad chunks. `bad` holds object names and chunk ids.
   * @param {string[]} bad
   */
  async forget(bad) {
    const packs = new Set();
    for (const item of bad) {
      const [kind, ...rest] = item.split("/");
      const last = rest.at(-1) || kind;
      if (kind === "repo.json") await this.store.put("repo.json", JSON.stringify(this.info, null, 2));
      // Already set aside by the check's two looks at it, or damaged while set aside: nothing more to move.
      else if (kind === "damaged") await this.store.enlist?.(item);
      else if (kind === "snapshots") { if ((await this.listSnapshots()).includes(last)) await this.setSnapshotAside(last); }
      else if (kind === "packs" || kind === "index") packs.add(last);
      else if (kind === "blobs" || this.blobs.has(last)) await this.removeBlobs([last]);
      else if (this.index.has(last)) packs.add(this.index.get(last).pack);
    }
    for (const pack of packs) {
      const ids = [...this.index].filter(([, at]) => at.pack === pack).map(([id]) => id);
      const good = [];
      for (const id of ids) {
        const plain = await this.read(id).catch((error) => { if (error.code !== "damaged") throw error; return null; });
        if (plain) good.push(plain);
      }
      for (const id of ids) this.index.delete(id);
      // Written again before anything goes: older versions use chunks no later run could send again.
      for (const plain of good) await this.add(plain);
      await this.flush();
      // Index first: one left behind would say the chunks of a deleted pack are there.
      await this.store.delete(`index/${pack}`);
      await this.store.delete(shard("packs", pack));
    }
  }

  /** One writer at a time. Returns the function that releases the lock. */
  async lock(options) { return this.store.lock(options); }
}
