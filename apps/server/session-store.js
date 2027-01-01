// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import fs from "node:fs/promises";
import path from "node:path";
import { swallow } from "./observability.js";
import { writeFileAtomic } from "./json-file.js";

// Weak references: tests and short-lived services create stores that must stay collectable.
const openStores = new Set();

/** Another owner of a file: its "queue" is waited for too, and must never reject. @param {{ queue: Promise<any> }} owner */
export function flushAtShutdown(owner) { openStores.add(new WeakRef(owner)); }

// On shutdown, waits (at most timeoutMs) for every store's queued write, so a change acknowledged to a client is not lost.
export async function flushAllStores(timeoutMs = 3000) {
  const writes = [...openStores].map((reference) => reference.deref()?.queue).filter(Boolean);
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); });
  try {
    return await Promise.race([Promise.all(writes).then(() => true), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// For /api/health: stores with a write queued or in progress.
export function pendingStoreWrites() {
  return [...openStores].filter((reference) => reference.deref()?.pending).length;
}

export class SessionStore {
  constructor(file) {
    this.file = file;
    openStores.add(new WeakRef(this));
    // Keys can come from requests (ids, profile names): no prototype, so "__proto__" or "constructor" are plain missing keys.
    this.data = Object.create(null);
    this.queue = Promise.resolve();
    /** @type {((id: string, value: any) => void) | null} Set by the owner to follow writes. */
    this.onChange = null;
    /** Fields an ordinary write cannot change, see hold(). @type {Set<string>} */
    this.held = new Set();
    /** @type {((id: string, value: any) => void)[]} */
    this.removalListeners = [];
  }

  // A field that only setHeld() changes on an existing record. Many writers put back a copy taken before an await: what
  // was decided meanwhile must not be lost under it.
  hold(field) { this.held.add(field); }

  async setHeld(id, field, value) {
    const entry = this.get(id);
    if (!entry) return;
    const { [field]: _previous, ...rest } = entry;
    this.data[id] = value === null || value === undefined ? rest : { ...rest, [field]: value };
    this.onChange?.(id, this.data[id]);
    await this.persist();
  }

  followRemovals(listener) { this.removalListeners.push(listener); }

  keepingHeld(id, value) {
    const current = this.data[id];
    if (!current || !value || !this.held.size) return value;
    const next = { ...value };
    for (const field of this.held) {
      if (current[field] === undefined) delete next[field];
      else next[field] = current[field];
    }
    return next;
  }

  // A file left unreadable (power cut, full disk) falls back to the last good copy instead of stopping the server at boot.
  async load() {
    try {
      this.data = Object.assign(Object.create(null), JSON.parse(await fs.readFile(this.file, "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") return;
      if (!(error instanceof SyntaxError)) throw error;
      const saved = await fs.readFile(`${this.file}.prev`, "utf8").then(JSON.parse, () => null);
      if (!saved) throw error;
      const aside = `${this.file}.corrupt-${Date.now()}`;
      await fs.rename(this.file, aside).catch(swallow("session-store.set-aside", { ignore: ["ENOENT"] }));
      console.warn(`[storage] ${path.basename(this.file)} unreadable (${error.message}): previous copy restored, damaged file kept as ${path.basename(aside)}.`);
      this.data = Object.assign(Object.create(null), saved);
    }
  }

  get(id) {
    return Object.hasOwn(this.data, id) ? this.data[id] || null : null;
  }

  all() {
    return this.data;
  }

  async set(id, value) {
    const next = this.keepingHeld(id, value);
    this.data[id] = next;
    this.onChange?.(id, next);
    await this.persist();
  }

  // Told while the record is still there: what it holds (a pause) is taken over before it goes.
  announceRemoval(id) {
    const removed = this.get(id);
    if (removed) for (const listener of this.removalListeners) listener(id, removed);
  }

  async remove(id) {
    this.announceRemoval(id);
    delete this.data[id];
    await this.persist();
  }

  async setMany(entries) {
    for (const [id, entry] of entries) {
      const value = this.keepingHeld(id, entry);
      this.data[id] = value;
      this.onChange?.(id, value);
    }
    await this.persist();
  }

  // Calls that arrive while a write is waiting share it: a burst of changes costs one serialization, not one per change.
  // Every caller still resolves only once a write that contains its change is on disk.
  persist() {
    if (this.pending) return this.pending;
    const write = this.queue.then(async () => {
      this.pending = null;
      const content = `${JSON.stringify(this.data, null, 2)}\n`;
      await this.keepPrevious();
      await writeFileAtomic(this.file, content, { dirMode: 0o700 });
    });
    this.pending = write;
    // One failed write (e.g. ENOSPC) must not poison every later persist.
    this.queue = write.catch(() => { if (this.pending === write) this.pending = null; });
    return write;
  }

  // Last good copy for load(), refreshed at most every ten minutes.
  async keepPrevious() {
    const now = Date.now();
    if (now - (this.previousAt || 0) < 10 * 60_000) return;
    // Before the first write there is nothing to keep: the next write will try again.
    if (await fs.copyFile(this.file, `${this.file}.prev`).then(() => true, () => false)) this.previousAt = now;
  }
}
