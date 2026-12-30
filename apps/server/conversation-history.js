// SPDX-License-Identifier: AGPL-3.0-only
import { TranscriptCache } from "./transcript-cache.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SessionStore } from "./session-store.js";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "./json-file.js";

const FIELD = "conversationHistory";
const REF = "conversationHistoryRef";
const CACHE_SIZE = 16;

const fileName = (id) => (/^[A-Za-z0-9_-]{1,120}$/.test(id) ? id : `h-${crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 32)}`);

// Agent sessions whose displayed history lives in one file per session, outside sessions.json: the index stays
// small, and a change to one session no longer rewrites every agent's history. Metadata keeps only a reference.
// Writers keep the old contract: setting `conversationHistory` stores it, setting it to null (or []) clears it,
// leaving it out keeps what is stored.
export class SessionsStore extends SessionStore {
  constructor(file, { historyDir = path.join(path.dirname(file), "conversation-history"), log = console } = {}) {
    super(file);
    this.historyDir = historyDir;
    this.log = log;
    this.cache = new TranscriptCache(16 * 1024 * 1024, CACHE_SIZE);
    this.fileQueue = Promise.resolve();
  }

  // History files are written in call order, so two quick changes to one session cannot land reversed.
  serial(task) {
    const run = this.fileQueue.then(task);
    this.fileQueue = run.catch(() => {});
    return run;
  }

  historyFile(id) { return path.join(this.historyDir, `${fileName(id)}.json`); }

  // sessions.json written by an older version carries the history inline: moved out once, original kept aside.
  async load() {
    await super.load();
    const inline = Object.entries(this.data).filter(([, value]) => value && Array.isArray(value[FIELD]));
    if (!inline.length) return;
    const backup = `${this.file}.pre-history`;
    await fs.copyFile(this.file, backup, fs.constants.COPYFILE_EXCL).catch((error) => { if (error.code !== "EEXIST") throw error; });
    for (const [id, value] of inline) {
      const { stored, written } = this.detach(id, value);
      await written;
      this.data[id] = stored;
    }
    await this.persist();
    this.log.warn?.(`[stockage] historique de ${inline.length} conversation(s) sorti de ${path.basename(this.file)} (copie d'origine : ${path.basename(backup)}).`);
  }

  async set(id, value) { return this.setMany([[id, value]]); }

  // Metadata lands at once, in call order; only the files are awaited. Waiting for a long history first let its older
  // copy of the agent overwrite a state set meanwhile, or bring back an agent removed meanwhile.
  async setMany(entries) {
    const files = [];
    for (const [id, value] of entries) {
      const { stored, written } = this.detach(id, this.keepingHeld(id, value));
      this.data[id] = stored;
      this.onChange?.(id, stored);
      files.push(written);
    }
    const failed = (await Promise.allSettled(files)).find((result) => result.status === "rejected");
    await this.persist();
    if (failed) throw failed.reason;
  }

  // An archived agent keeps its own copy of the history, in the same folder so that backups and moves carry it.
  archivedHistoryFile(id) { return path.join(this.historyDir, `archived-${fileName(id)}.json`); }

  // Copied as it is on disk, before the archive is written: a failure leaves the agent and its history in place.
  async archiveHistory(id, metadata) {
    const inline = metadata?.[FIELD];
    const ref = metadata?.[REF];
    return this.serial(async () => {
      const target = this.archivedHistoryFile(id);
      if (Array.isArray(inline) && inline.length) await writeJsonAtomic(target, inline, { space: 0, dirMode: 0o700 });
      else if (ref) {
        try { await writeFileAtomic(target, await fs.readFile(this.historyFile(ref)), { dirMode: 0o700 }); }
        catch (error) { if (error.code !== "ENOENT") throw error; return false; }
      } else return false;
      return true;
    });
  }

  async archivedHistory(id) {
    const history = await readJsonFile(this.archivedHistoryFile(id), [], { log: this.log });
    return Array.isArray(history) ? history : [];
  }

  // One that could not be read was already renamed by the reader, and stays in the folder: nothing left to copy.
  copyArchivedHistory(id, copyId) {
    return this.serial(async () => {
      const content = await fs.readFile(this.archivedHistoryFile(id)).catch((error) => { if (error.code !== "ENOENT") throw error; });
      if (content) await writeFileAtomic(this.archivedHistoryFile(copyId), content, { dirMode: 0o700 });
    });
  }

  dropArchivedHistory(id) { return this.serial(() => fs.rm(this.archivedHistoryFile(id), { force: true })); }

  async remove(id) {
    this.announceRemoval(id);
    delete this.data[id];
    this.cache.delete(id);
    // Queued now, so an agent created again under this id writes its own history after this removal.
    const removed = this.serial(() => fs.rm(this.historyFile(id), { force: true }));
    await Promise.all([this.persist(), removed]);
  }

  // Metadata to store now, and the promise of its history file.
  detach(id, value) {
    if (!value || typeof value !== "object") return { stored: value, written: null };
    const { [FIELD]: history, ...rest } = value;
    if (Object.hasOwn(value, FIELD)) {
      if (Array.isArray(history) && history.length) return { stored: { ...rest, [REF]: id }, written: this.writeHistory(id, history) };
      delete rest[REF];
      this.cache.delete(id);
      return { stored: rest, written: this.serial(() => fs.rm(this.historyFile(id), { force: true })) };
    }
    // Metadata copied from another session: give this one its own copy, so deleting either keeps the other's history.
    if (rest[REF] && rest[REF] !== id) return { stored: rest, written: this.copyHistory(rest[REF], id) };
    return { stored: rest, written: null };
  }

  writeHistory(id, history) {
    this.remember(id, history);
    return this.serial(() => writeJsonAtomic(this.historyFile(id), history, { space: 0, dirMode: 0o700 })).catch((error) => {
      // Not on disk: reads must not show it as saved.
      this.cache.delete(id);
      throw error;
    });
  }

  async copyHistory(source, id) {
    // Same queue as the source's removal: the file is read before it can go.
    const copied = await this.serial(async () => {
      const history = this.cache.get(source)?.entries || await this.readHistory(source);
      if (history.length) await writeJsonAtomic(this.historyFile(id), history, { space: 0, dirMode: 0o700 });
      return history;
    });
    const current = this.data[id];
    if (current?.[REF] !== source) return;
    const { [REF]: _source, ...rest } = current;
    this.data[id] = copied.length ? { ...rest, [REF]: id } : rest;
  }

  remember(id, history) {
    this.cache.set(id, { entries: history });
  }

  async historyOf(ref) {
    if (!ref) return [];
    const cached = this.cache.get(ref);
    if (cached) return cached.entries;
    const list = await this.serial(() => this.readHistory(ref));
    // A history set while this one was read is the current one.
    if (!this.cache.get(ref)) this.remember(ref, list);
    return list;
  }

  async readHistory(ref) {
    const history = await readJsonFile(this.historyFile(ref), [], { log: this.log });
    return Array.isArray(history) ? history : [];
  }

  // Stored history for this metadata (inline in tests and old copies, otherwise read from its file on demand).
  async conversationHistory(metadata) {
    if (!metadata) return [];
    if (Array.isArray(metadata[FIELD])) return metadata[FIELD];
    return this.historyOf(metadata[REF]);
  }
}

// Undo the split, for going back to a version that expects the history inside sessions.json. Run with Noyau stopped.
export async function inlineConversationHistory(file, { historyDir = path.join(path.dirname(file), "conversation-history") } = {}) {
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  const store = new SessionsStore(file, { historyDir, log: {} });
  let restored = 0;
  for (const [id, value] of Object.entries(data)) {
    if (!value?.[REF]) continue;
    const { [REF]: ref, ...rest } = value;
    const history = await store.historyOf(ref);
    data[id] = history.length ? { ...rest, [FIELD]: history } : rest;
    restored += 1;
  }
  await writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
  return restored;
}
