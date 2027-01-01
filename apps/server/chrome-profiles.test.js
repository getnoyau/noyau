// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";

test("Chrome is lent to one agent at a time, in order, only with enough memory", async () => {
  const { ChromeLock } = await import("./chrome-profiles.js");
  let clock = 0, free = 8000, tabs = 3; const gone = new Set();
  const lock = new ChromeLock({ memory: async () => free, renderers: async () => tabs, alive: (id) => !gone.has(id), now: () => clock, idleMs: 1000, minFreeMb: 3000, maxRenderers: 10 });
  assert.equal((await lock.acquire("a")).granted, true);
  assert.deepEqual(await lock.acquire("b"), { granted: false, position: 1, reason: "Another agent is using Chrome." });
  assert.equal((await lock.acquire("c")).position, 2);
  assert.equal((await lock.acquire("c")).reason, "Another agent is using Chrome.");
  lock.release("a");
  assert.equal((await lock.acquire("c")).granted, false, "c must wait for b");
  free = 1000;
  assert.match((await lock.acquire("b")).reason, /Not enough free memory/);
  free = 8000; tabs = 40;
  assert.match((await lock.acquire("b")).reason, /Trop d'onglets/);
  tabs = 3;
  assert.equal((await lock.acquire("b")).granted, true);
  clock = 5000;
  assert.equal(lock.status("c").holder, null, "idle lock expires");
  gone.add("c");
  assert.equal(lock.status("c").position, null, "stopped agents leave the queue");
});
