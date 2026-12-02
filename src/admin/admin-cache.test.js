// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { cachedApi, clearAdminCache, onCachedUpdate, peekCached } from "./admin-cache.js";

const fakeApi = (answers) => {
  const calls = [];
  const api = async (path, options = {}) => { calls.push([path, options.method || "GET"]); return answers.shift(); };
  return { api, calls };
};

test("seconde lecture : ancienne donnée tout de suite, nouvelle en arrière-plan et signalée", async () => {
  clearAdminCache();
  let clock = 0;
  const { api, calls } = fakeApi([{ v: 1 }, { v: 2 }]);
  const cached = cachedApi(api, { now: () => clock });
  assert.deepEqual(await cached("/a"), { v: 1 });
  clock = 60_000;
  const seen = [];
  const off = onCachedUpdate((path, data) => seen.push([path, data.v]));
  assert.deepEqual(await cached("/a"), { v: 1 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  off();
  assert.deepEqual(peekCached("/a"), { v: 2 });
  assert.deepEqual(seen, [["/a", 2]]);
  assert.equal(calls.length, 2);
});

test("relecture rapprochée et refresh=1 : réseau direct", async () => {
  clearAdminCache();
  let clock = 0;
  const { api, calls } = fakeApi([{ v: 1 }, { v: 2 }, { v: 3 }, { v: 4 }]);
  const cached = cachedApi(api, { now: () => clock });
  await cached("/b");
  clock = 60_000;
  assert.deepEqual(await cached("/b"), { v: 1 });
  clock = 61_000;
  assert.deepEqual(await cached("/b"), { v: 3 });
  clock = 62_000;
  assert.deepEqual(await cached("/b?refresh=1"), { v: 4 });
});

test("une écriture vide le cache", async () => {
  clearAdminCache();
  const { api } = fakeApi([{ v: 1 }, { ok: true }, { v: 2 }]);
  const cached = cachedApi(api, { now: () => 60_000 });
  await cached("/c");
  await cached("/c", { method: "PUT", body: "{}" });
  assert.equal(peekCached("/c"), undefined);
  assert.deepEqual(await cached("/c"), { v: 2 });
});

test("?refresh=1 lit le réseau mais range sous le chemin nu", async () => {
  clearAdminCache();
  const { api } = fakeApi([{ v: 1 }]);
  await cachedApi(api)("/d?refresh=1");
  assert.deepEqual(peekCached("/d"), { v: 1 });
});
