// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SwrCache } from "./swr-cache.js";
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("sert l'ancien résultat pendant un seul recalcul, attend après une action", async () => {
  let now = 0; let calls = 0; let release;
  const cache = new SwrCache({ now: () => now });
  const slow = () => { calls += 1; return new Promise((resolve) => { release = resolve; }); };
  const first = cache.get("k", slow); await tick(); release("v1");
  assert.equal(await first, "v1");
  now = 5000;
  assert.equal(await cache.get("k", slow), "v1", "périmé servi tout de suite");
  assert.equal(await cache.get("k", slow), "v1");
  assert.equal(calls, 2, "un seul recalcul en fond");
  release("v2"); await tick();
  assert.equal(await cache.get("k", slow), "v2");
  cache.clear();
  const after = cache.get("k", slow); await tick(); release("v3");
  assert.equal(await after, "v3", "après clear on attend le frais");
});

test("une erreur sans résultat connu remonte et ne reste pas en cache", async () => {
  const cache = new SwrCache();
  await assert.rejects(cache.get("k", () => { throw new Error("boom"); }), /boom/);
  assert.equal(await cache.get("k", () => "ok"), "ok");
});
