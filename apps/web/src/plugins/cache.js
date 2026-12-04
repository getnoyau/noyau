// SPDX-License-Identifier: AGPL-3.0-only
import { trEnglish as plain } from "../i18n.js";
// noyau:cache : a key/value cache of a frame page on this device. One IndexedDB database per plugin, 5 MB at most,
// entries scoped to the signed-in account; dropped when the plugin is gone and at sign-out.
export const PLUGIN_CACHE_MAX = 5 * 1024 * 1024;
export const CACHE_PREFIX = "noyau-plugin-cache:";
const REGISTRY = "noyau:plugin-caches";
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,119}$/;
const SEP = "\u0001";
const bytes = (text) => new TextEncoder().encode(text).length;

// IndexedDB behind a small interface (all, write, drop, names), so the rules above are tested with a memory one.
export function indexedDbBackend(idb = globalThis.indexedDB) {
  const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const open = (name) => { const request = idb.open(name, 1); request.onupgradeneeded = () => request.result.createObjectStore("entries", { keyPath: "k" }); return done(request); };
  const tx = async (name, mode, work) => {
    const db = await open(name);
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction("entries", mode);
        const result = work(transaction.objectStore("entries"));
        transaction.oncomplete = () => resolve(result?.result);
        transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error("IndexedDB"));
      });
    } finally { db.close(); }
  };
  return {
    all: (name) => tx(name, "readonly", (store) => store.getAll()),
    write: (name, puts, deletes) => tx(name, "readwrite", (store) => { for (const key of deletes) store.delete(key); for (const record of puts) store.put(record); }),
    drop: (name) => new Promise((resolve) => { const request = idb.deleteDatabase(name); request.onsuccess = request.onerror = request.onblocked = () => resolve(); }),
    names: async () => (typeof idb.databases === "function" ? (await idb.databases().catch(() => [])).map((item) => item.name).filter(Boolean) : []),
  };
}

export function memoryBackend() {
  const dbs = new Map();
  const db = (name) => { if (!dbs.has(name)) dbs.set(name, new Map()); return dbs.get(name); };
  return {
    dbs,
    all: async (name) => [...db(name).values()].map((record) => ({ ...record })),
    write: async (name, puts, deletes) => { const store = db(name); for (const key of deletes) store.delete(key); for (const record of puts) store.set(record.k, { ...record }); },
    drop: async (name) => { dbs.delete(name); },
    names: async () => [...dbs.keys()],
  };
}

export function createPluginCache({ backend = indexedDbBackend(), storage = globalThis.localStorage, max = PLUGIN_CACHE_MAX } = {}) {
  const queues = new Map();
  // Serializes writes per plugin so quota checks and puts see the same entries; drops settled queues.
  const serial = (name, work) => {
    const run = (queues.get(name) || Promise.resolve()).catch(() => {}).then(work);
    const tail = run.catch(() => {}).finally(() => { if (queues.get(name) === tail) queues.delete(name); });
    queues.set(name, tail);
    return run;
  };
  const registry = () => { try { return new Set(JSON.parse(storage?.getItem(REGISTRY) || "[]")); } catch { return new Set(); } };
  const remember = (pluginId, add) => { const set = registry(); if (add) set.add(pluginId); else set.delete(pluginId); try { storage?.setItem(REGISTRY, JSON.stringify([...set])); } catch { /* private mode */ } };
  const dbName = (pluginId) => `${CACHE_PREFIX}${pluginId}`;

  async function call(pluginId, profileId, data, tr = plain) {
    if (!profileId) throw new Error(tr("plugins.cacheUnavailableWithoutAccount"));
    const op = String(data?.op || "");
    const name = dbName(pluginId);
    const prefix = `${profileId}${SEP}`;
    const key = () => { const value = String(data?.key ?? ""); if (!KEY.test(value)) throw new Error(tr("plugins.invalidCacheKey")); return value; };
    const own = async () => (await backend.all(name)).filter((record) => record.k.startsWith(prefix));
    if (op === "get") { const id = prefix + key(); const record = (await backend.all(name)).find((item) => item.k === id); return { value: record ? JSON.parse(record.v) : null, found: Boolean(record) }; }
    if (op === "keys") return { keys: (await own()).map((record) => record.k.slice(prefix.length)).sort() };
    if (op === "usage") return { bytes: (await backend.all(name)).reduce((sum, record) => sum + record.n, 0), max };
    if (op === "delete") { const id = prefix + key(); return serial(name, async () => { await backend.write(name, [], [id]); return { deleted: true }; }); }
    if (op === "clear") return serial(name, async () => { const list = await own(); await backend.write(name, [], list.map((record) => record.k)); return { deleted: list.length }; });
    if (op === "set") {
      const id = prefix + key();
      let text;
      try { text = JSON.stringify(data.value ?? null); } catch { throw new Error(tr("plugins.invalidCacheValueJsonExpected")); }
      if (text === undefined) throw new Error(tr("plugins.invalidCacheValueJsonExpected"));
      const size = bytes(id) + bytes(text);
      return serial(name, async () => {
        const all = await backend.all(name);
        const used = all.reduce((sum, record) => sum + (record.k === id ? 0 : record.n), 0);
        if (used + size > max) throw Object.assign(new Error(tr("plugins.cacheFullMbMostPer", Math.round(max / 1024 / 1024))), { status: 413 });
        remember(pluginId, true);
        await backend.write(name, [{ k: id, v: text, n: size }], []);
        return { bytes: used + size, max };
      });
    }
    throw new Error(tr("plugins.unknownCacheOperation"));
  }

  // Every cache of a plugin not in keep (null: all of them), on this device.
  async function purge(keep = null) {
    const ids = new Set([...registry(), ...(await backend.names().catch(() => [])).filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => name.slice(CACHE_PREFIX.length))]);
    const gone = [...ids].filter((id) => !keep || !keep.has(id));
    for (const id of gone) { await serial(dbName(id), () => backend.drop(dbName(id))); remember(id, false); }
    return gone;
  }

  return { call, purge };
}
