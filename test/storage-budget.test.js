// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { freeStorage, installStorageGuard, trimToBudget } from "../apps/web/src/storage-budget.js";

// A Storage look-alike with a character quota, written through a shared prototype like the browser's.
function quotaStorage(limit, seed = {}) {
  const map = new Map(Object.entries(seed));
  const used = () => [...map].reduce((total, [k, v]) => total + k.length + v.length, 0);
  const proto = {
    setItem(key, value) {
      const previous = map.get(key);
      if (used() - (previous == null ? 0 : key.length + previous.length) + key.length + String(value).length > limit) throw Object.assign(new Error("full"), { name: "QuotaExceededError", code: 22 });
      map.set(key, String(value));
    },
  };
  const storage = Object.create(proto, {
    length: { get: () => map.size },
    key: { value: (i) => [...map.keys()][i] ?? null },
    getItem: { value: (k) => map.get(k) ?? null },
    removeItem: { value: (k) => map.delete(k) },
  });
  return { storage, proto, map };
}

const cache = (at, size) => JSON.stringify({ at, value: "x".repeat(size) });

test("a write into full storage frees disposable caches and succeeds", () => {
  const { storage, proto, map } = quotaStorage(200_000, {
    "noyau:token": "secret-token", "noyau:profile": "sam", "noyau:theme": "dark",
    "noyau-cache-old": cache(1, 60_000), "noyau-cache-new": cache(2, 60_000),
    "noyau-thumb:/a.png": "d".repeat(40_000),
  });
  installStorageGuard(storage, proto);
  storage.setItem("noyau:conversations:sam", "c".repeat(120_000));
  assert.equal(map.get("noyau:conversations:sam").length, 120_000);
  for (const key of ["noyau:token", "noyau:profile", "noyau:theme"]) assert.ok(map.has(key), key);
  assert.ok(!map.has("noyau-cache-old"), "oldest view cache goes first");
});

test("settings are never removed: a write that cannot fit still fails", () => {
  const { storage, proto, map } = quotaStorage(1_000, { "noyau:token": "t".repeat(900) });
  installStorageGuard(storage, proto);
  assert.throws(() => storage.setItem("noyau:theme", "x".repeat(500)), { name: "QuotaExceededError" });
  assert.equal(map.get("noyau:token").length, 900);
});

test("the key being written is not evicted to make room for itself", () => {
  const { storage, map } = quotaStorage(Infinity, { "noyau-cache-a": cache(1, 100), "noyau-cache-b": cache(2, 100) });
  freeStorage(storage, 10_000, { keep: "noyau-cache-b" });
  assert.deepEqual([...map.keys()], ["noyau-cache-b"]);
});

test("startup trims storage above the budget down to 80 %, caches in tier order", () => {
  const { storage, map } = quotaStorage(Infinity, {
    "noyau:token": "t", "noyau-cache-a": cache(1, 50_000), "noyau-thumb:/x": "d".repeat(50_000), "noyau:conversations:sam": "c".repeat(50_000),
  });
  const { removed } = trimToBudget(storage, 120_000);
  assert.equal(removed, 2);
  assert.deepEqual([...map.keys()].sort(), ["noyau:conversations:sam", "noyau:token"]);
  assert.deepEqual(trimToBudget(storage, 120_000).removed, 0);
});
