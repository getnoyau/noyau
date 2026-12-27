// SPDX-License-Identifier: AGPL-3.0-only
// Native app: session tokens and Noyau Connect cookies live in the Keychain / Android Keystore (NoyauSecureStore plugin),
// not in WebView localStorage. The plugin is async and the code reads these keys synchronously, so they are loaded once
// before the app renders, then served from memory and written through. localStorage stays the store for everything else.
export const SECURE_KEYS = Object.freeze(["noyau:token", "token", "noyau:home-token", "noyau:home-cookies", "noyau:server-tokens"]);

let pending = Promise.resolve();

// Resolves true once installed. False leaves localStorage untouched: web build, or a binary without the plugin
// (a newer live UI on an older app), where the tokens must keep working where they are.
export async function installSecureStorage({ native, plugin, storage = globalThis.localStorage, proto = globalThis.Storage?.prototype, keys = SECURE_KEYS, timeoutMs = 3000 } = {}) {
  if (!native || !plugin || !storage || !proto || proto.__noyauSecure) return false;
  const raw = { get: proto.getItem, set: proto.setItem, remove: proto.removeItem, clear: proto.clear };
  const cache = new Map();
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("secure storage timeout")), timeoutMs); });
  const call = (work) => Promise.race([work, late]);
  try {
    for (const key of keys) {
      let value = (await call(plugin.get({ key })))?.value ?? null;
      // localStorage only holds what an older build or a refused secure write left: it is the newer value.
      const legacy = raw.get.call(storage, key);
      if (legacy !== null && legacy !== value) { await call(plugin.set({ key, value: legacy })); value = legacy; }
      if (value !== null) cache.set(key, value);
    }
  } catch { return false; } finally { clearTimeout(timer); }
  // Removed only once every key is safely in the secure store.
  for (const key of keys) raw.remove.call(storage, key);
  const secure = new Set(keys);
  const mine = (target, key) => target === storage && secure.has(String(key));
  // A write the secure store refuses falls back to localStorage, so the session survives; the next launch migrates it.
  const queue = (work, key, value) => { pending = pending.then(work).catch(() => { if (value !== undefined) raw.set.call(storage, key, value); }); return pending; };
  Object.defineProperty(proto, "__noyauSecure", { value: true, configurable: true });
  proto.getItem = function getItem(key) { return mine(this, key) ? (cache.has(String(key)) ? cache.get(String(key)) : null) : raw.get.call(this, key); };
  proto.setItem = function setItem(key, value) {
    if (!mine(this, key)) return raw.set.call(this, key, value);
    const name = String(key); const text = String(value);
    cache.set(name, text); queue(() => plugin.set({ key: name, value: text }), name, text);
  };
  proto.removeItem = function removeItem(key) {
    if (!mine(this, key)) return raw.remove.call(this, key);
    const name = String(key);
    cache.delete(name); queue(() => plugin.remove({ key: name }), name);
  };
  proto.clear = function clear() {
    if (this === storage) for (const key of secure) { cache.delete(key); queue(() => plugin.remove({ key }), key); }
    return raw.clear.call(this);
  };
  return true;
}

// Before a reload or sign-out returns: the last write or removal has reached the secure store.
export const secureStorageSettled = () => pending;
