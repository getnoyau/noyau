// SPDX-License-Identifier: AGPL-3.0-only
// The token is stored sealed: AES-GCM with a key that cannot be exported, kept in this extension's IndexedDB.
// chrome.storage.local only ever holds ciphertext; nothing goes to chrome.storage.sync.
const DB_NAME = "noyau-vault";
const STORE = "keys";
const KEY_ID = "token-key";
const RECORD = "connection";

const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export async function seal(key, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
  return { iv: toBase64(iv), data: toBase64(data) };
}

export async function unseal(key, sealed) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.data));
  return new TextDecoder().decode(plain);
}

export const newKey = () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

function idbKeys() {
  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const run = async (mode, work) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const request = work(db.transaction(STORE, mode).objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  };
  return {
    get: () => run("readonly", (store) => store.get(KEY_ID)),
    set: (key) => run("readwrite", (store) => store.put(key, KEY_ID)),
    clear: () => run("readwrite", (store) => store.delete(KEY_ID)),
  };
}

export class Vault {
  constructor({ storage = globalThis.chrome?.storage?.local, keys = idbKeys() } = {}) {
    Object.assign(this, { storage, keys });
  }

  async key({ create = false } = {}) {
    const existing = await this.keys.get();
    if (existing || !create) return existing || null;
    const key = await newKey();
    await this.keys.set(key);
    return key;
  }

  async save({ origin, token, tokenId, name }) {
    const key = await this.key({ create: true });
    await this.storage.set({ [RECORD]: { origin, tokenId, name, token: await seal(key, token), pairedAt: Date.now() } });
  }

  // { origin, token, tokenId, name } or null when not connected (or the key was lost: connecting again fixes it).
  async load() {
    const record = (await this.storage.get(RECORD))[RECORD];
    if (!record?.origin || !record.token) return null;
    const key = await this.key();
    if (!key) return null;
    try {
      return { origin: record.origin, tokenId: record.tokenId, name: record.name, token: await unseal(key, record.token) };
    } catch {
      return null;
    }
  }

  async clear() {
    await this.storage.remove(RECORD);
    await this.keys.clear();
  }
}

// Installed by Noyau on its own computer: the copy holds a key made by the user's click. Read once, then sealed here;
// Noyau deletes the file as soon as the key is used. A new install (a new key) replaces the connection.
export const PRESET_FILE = "noyau-preset.json";
const PRESET_APPLIED = "presetApplied";

export async function applyPreset({ vault = new Vault(), storage = globalThis.chrome?.storage?.local, fetchImpl = globalThis.fetch?.bind(globalThis), url = globalThis.chrome?.runtime?.getURL?.(PRESET_FILE) } = {}) {
  if (!url || !fetchImpl) return false;
  const preset = await fetchImpl(url).then((response) => (response.ok ? response.json() : null)).catch(() => null);
  if (!preset?.origin || !preset.token || !preset.tokenId) return false;
  const applied = (await storage.get(PRESET_APPLIED).catch(() => ({})))?.[PRESET_APPLIED];
  if (applied === preset.tokenId) return false;
  await vault.save({ origin: preset.origin, token: preset.token, tokenId: preset.tokenId, name: preset.name || "" });
  await storage.set({ [PRESET_APPLIED]: preset.tokenId });
  return true;
}
