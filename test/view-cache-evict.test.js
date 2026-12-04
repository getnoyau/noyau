// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { evictViewCaches } from "../apps/web/src/view-cache-evict.js";

function memoryStorage(seed) {
  const map = new Map(Object.entries(seed));
  return { get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
}

test("full storage drops the oldest view caches and keeps settings and sign-in", () => {
  const storage = memoryStorage({
    "noyau:profile": "sam", "noyau:token": "t",
    "noyau-cache-a": JSON.stringify({ value: 1, at: 100 }), "noyau-cache-b": JSON.stringify({ value: 2, at: 300 }),
    "noyau-cache-c": JSON.stringify({ value: 3, at: 200 }), "noyau-cache-d": "broken",
  });
  const { removed } = evictViewCaches(storage, 1);
  assert.equal(removed, 2);
  assert.deepEqual([...storage.map.keys()].sort(), ["noyau-cache-b", "noyau-cache-c", "noyau:profile", "noyau:token"]);
});
