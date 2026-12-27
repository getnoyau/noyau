// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { SECURE_KEYS, installSecureStorage, secureStorageSettled } from "./secure-storage.js";
import { forgetNativeCredentials, rememberSessionToken, sessionToken } from "./session-token.js";

// A Storage look-alike whose methods live on a prototype, as in the WebView.
function webStorage(entries = {}) {
  class FakeStorage {
    constructor() { this.map = new Map(Object.entries(entries)); }
    getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
    setItem(key, value) { this.map.set(key, String(value)); }
    removeItem(key) { this.map.delete(key); }
    clear() { this.map.clear(); }
  }
  return { storage: new FakeStorage(), other: new FakeStorage(), proto: FakeStorage.prototype };
}
function vault(entries = {}, { failGet = false, failSet = false } = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    async get({ key }) { if (failGet) throw new Error("not implemented"); return { value: map.has(key) ? map.get(key) : null }; },
    async set({ key, value }) { if (failSet) throw new Error("keychain"); map.set(key, value); },
    async remove({ key }) { map.delete(key); },
  };
}

test("tokens move from localStorage to the secure store, and are read and written there from then on", async () => {
  const { storage, other, proto } = webStorage({ "noyau:token": "old-token", token: "old-token", "noyau:home-token": "relay", "noyau:profile": "sam" });
  const plugin = vault();
  assert.equal(await installSecureStorage({ native: true, plugin, storage, proto }), true);
  // Gone from the WebView store, still readable by the app through the same synchronous calls.
  for (const key of ["noyau:token", "token", "noyau:home-token"]) assert.equal(storage.map.has(key), false, key);
  assert.equal(plugin.map.get("noyau:token"), "old-token");
  assert.equal(sessionToken(storage, true), "old-token");
  assert.equal(storage.getItem("noyau:home-token"), "relay");
  assert.equal(storage.getItem("noyau:profile"), "sam", "other keys untouched");

  rememberSessionToken("new-token", storage, true);
  await secureStorageSettled();
  assert.equal(plugin.map.get("noyau:token"), "new-token");
  assert.equal(storage.map.has("noyau:token"), false, "never written back to localStorage");
  storage.setItem("noyau:home-cookies", JSON.stringify({ "https://n1.home.example": [{ name: "s" }] }));
  forgetNativeCredentials("https://n1.home.example", storage);
  await secureStorageSettled();
  assert.equal(sessionToken(storage, true), null);
  assert.equal(plugin.map.has("noyau:token"), false);
  assert.deepEqual(JSON.parse(plugin.map.get("noyau:home-cookies")), {});

  other.setItem("noyau:token", "session-storage");
  assert.equal(other.map.get("noyau:token"), "session-storage", "another Storage object is not intercepted");
  storage.clear();
  await secureStorageSettled();
  assert.equal(plugin.map.size, 0);
  delete proto.__noyauSecure;
});

test("the next launch reads the secure store, so a token survives the WebView dropping localStorage", async () => {
  const { storage, proto } = webStorage();
  assert.equal(await installSecureStorage({ native: true, plugin: vault({ "noyau:token": "kept" }), storage, proto }), true);
  assert.equal(sessionToken(storage, true), "kept");
});

test("an app binary without the plugin keeps its tokens in localStorage", async () => {
  const { storage, proto } = webStorage({ "noyau:token": "t" });
  const before = proto.getItem;
  assert.equal(await installSecureStorage({ native: true, plugin: vault({}, { failGet: true }), storage, proto }), false);
  assert.equal(proto.getItem, before);
  assert.equal(storage.getItem("noyau:token"), "t");
  assert.equal(await installSecureStorage({ native: true, plugin: vault({}, { failSet: true }), storage, proto }), false, "a failed migration keeps the token where it is");
  assert.equal(storage.map.get("noyau:token"), "t");
  const hung = { get: () => new Promise(() => {}) };
  assert.equal(await installSecureStorage({ native: true, plugin: hung, storage, proto, timeoutMs: 20 }), false);
  assert.equal(await installSecureStorage({ native: false, plugin: vault(), storage, proto }), false, "web build: nothing changes");
  assert.equal(storage.map.get("noyau:token"), "t");
});

test("a write the secure store refuses falls back to localStorage, and the next launch migrates it", async () => {
  const { storage, proto } = webStorage();
  const plugin = vault();
  await installSecureStorage({ native: true, plugin, storage, proto });
  plugin.set = async () => { throw new Error("keychain locked"); };
  storage.setItem("noyau:token", "fresh");
  await secureStorageSettled();
  assert.equal(storage.getItem("noyau:token"), "fresh");
  delete proto.__noyauSecure;
  const next = webStorage({ "noyau:token": "fresh" });
  const healthy = vault({ "noyau:token": "stale" });
  await installSecureStorage({ native: true, plugin: healthy, storage: next.storage, proto: next.proto });
  assert.equal(healthy.map.get("noyau:token"), "fresh");
  assert.equal(next.storage.map.has("noyau:token"), false);
});

test("the secure keys cover every token and cookie jar of the app", () => {
  assert.deepEqual([...SECURE_KEYS].sort(), ["noyau:home-cookies", "noyau:home-token", "noyau:server-tokens", "noyau:token", "token"]);
});
