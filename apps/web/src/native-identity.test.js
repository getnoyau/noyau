// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { restoreIdentity, saveIdentity } from "./native-identity.js";

const memoryStorage = (initial = {}) => { const map = new Map(Object.entries(initial)); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map }; };
const memoryPreferences = (initial = {}) => { const map = new Map(Object.entries(initial)); return { get: async ({ key }) => ({ value: map.get(key) ?? null }), set: async ({ key, value }) => { map.set(key, value); }, remove: async ({ key }) => { map.delete(key); }, map }; };

test("a wiped WebView storage gets the profile and server back from Preferences", async () => {
  const preferences = memoryPreferences();
  await saveIdentity({ storage: memoryStorage({ "noyau:profile": "alice", "noyau:native-server": "https://192.168.1.11:4242" }), preferences });
  const storage = memoryStorage();
  assert.deepEqual(await restoreIdentity({ storage, preferences }), ["noyau:profile", "noyau:native-server"]);
  assert.equal(storage.getItem("noyau:profile"), "alice");
  assert.equal(storage.getItem("noyau:native-server"), "https://192.168.1.11:4242");
});

test("restore never overwrites a newer value, and a sign-out clears the mirror", async () => {
  const preferences = memoryPreferences({ "noyau:identity:noyau:profile": "old" });
  const storage = memoryStorage({ "noyau:profile": "new" });
  assert.deepEqual(await restoreIdentity({ storage, preferences }), []);
  assert.equal(storage.getItem("noyau:profile"), "new");
  storage.removeItem("noyau:profile");
  await saveIdentity({ storage, preferences });
  assert.equal(preferences.map.has("noyau:identity:noyau:profile"), false);
});

test("a stuck Preferences bridge does not block startup", async () => {
  const preferences = { get: () => new Promise(() => {}) };
  assert.deepEqual(await restoreIdentity({ storage: memoryStorage(), preferences, timeoutMs: 20 }), []);
});

test("the periodic save only writes to Preferences when a value changed", async () => {
  const preferences = memoryPreferences();
  let writes = 0;
  const counted = { ...preferences, set: async (entry) => { writes += 1; await preferences.set(entry); }, remove: async (entry) => { writes += 1; await preferences.remove(entry); } };
  const storage = memoryStorage({ "noyau:profile": "alice", "noyau:native-server": "https://192.168.1.11:4242" });
  await saveIdentity({ storage, preferences: counted });
  await saveIdentity({ storage, preferences: counted });
  assert.equal(writes, 2);
  storage.setItem("noyau:profile", "bob");
  await saveIdentity({ storage, preferences: counted });
  assert.equal(writes, 3);
  assert.equal(preferences.map.get("noyau:identity:noyau:profile"), "bob");
});
