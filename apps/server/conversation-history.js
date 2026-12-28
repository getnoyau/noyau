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
    for (const [id, value] of inline) this.data[id] = await this.detach(id, value);
    await this.persist();
    this.log.warn?.(`[stockage] historique de ${inline.length} conversation(s) sorti de ${path.basename(this.file)} (copie d'origine : ${path.basename(backup)}).`);
  }

  async set(id, value) { return super.set(id, await this.detach(id, value)); }

  async setMany(entries) {
    const detached = [];
    for (const [id, value] of entries) detached.push([id, await this.detach(id, value)]);
    return super.setMany(detached);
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

  dropArchivedHistory(id) { return this.serial(() => fs.rm(this.archivedHistoryFile(id), { force: true })); }

  async remove(id) {
    await super.remove(id);
    this.cache.delete(id);
    await this.serial(() => fs.rm(this.historyFile(id), { force: true }));
  }

  async detach(id, value) {
    if (!value || typeof value !== "object") return value;
    const { [FIELD]: history, ...rest } = value;
    if (Object.hasOwn(value, FIELD)) {
      if (Array.isArray(history) && history.length) {
        await this.serial(() => writeJsonAtomic(this.historyFile(id), history, { space: 0, dirMode: 0o700 }));
        this.remember(id, history);
        return { ...rest, [REF]: id };
      }
      delete rest[REF];
      this.cache.delete(id);
      await this.serial(() => fs.rm(this.historyFile(id), { force: true }));
      return rest;
    }
    // Metadata copied from another session: give this one its own copy, so deleting either keeps the other's history.
    if (rest[REF] && rest[REF] !== id) {
      const copied = await this.historyOf(rest[REF]);
      return this.detach(id, { ...rest, [FIELD]: copied });
    }
    return rest;
  }

  remember(id, history) {
    this.cache.set(id, { entries: history });
  }

  async historyOf(ref) {
    if (!ref) return [];
    const cached = this.cache.get(ref);
    if (cached) return cached.entries;
    const history = await readJsonFile(this.historyFile(ref), [], { log: this.log });
    const list = Array.isArray(history) ? history : [];
    this.remember(ref, list);
    return list;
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
