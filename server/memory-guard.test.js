// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { MemoryGuard, memoryLevel } from "./memory-guard.js";

test("niveaux mémoire : marge, tendu, critique", () => {
  assert.equal(memoryLevel({ availableMb: 6000, swapUsedRatio: 0.1 }), "ok");
  assert.equal(memoryLevel({ availableMb: 2000, swapUsedRatio: 0.1 }), "tight");
  assert.equal(memoryLevel({ availableMb: 4000, swapUsedRatio: 0.7 }), "tight");
  assert.equal(memoryLevel({ availableMb: 1000, swapUsedRatio: 0 }), "critical");
  assert.equal(memoryLevel({ availableMb: 2400, swapUsedRatio: 0.9 }), "critical");
});

test("lancement retenu en zone critique seulement, veille demandée pendant l'attente", async () => {
  const readings = [{ availableMb: 900, swapUsedRatio: 0.9 }, { availableMb: 1000, swapUsedRatio: 0.5 }, { availableMb: 2000, swapUsedRatio: 0.2 }];
  const hibernated = [];
  const guard = new MemoryGuard({ read: async () => readings.shift() || { availableMb: 5000, swapUsedRatio: 0 }, pollMs: 1, spacingMs: 1, hibernate: async (state) => hibernated.push(state.level), log: {} });
  await guard.gate("a");
  assert.deepEqual(hibernated, ["critical", "critical"]);
  assert.equal(guard.waiting, 0);
});

test("lancements en série et lecture illisible = pas de blocage", async () => {
  const order = [];
  const guard = new MemoryGuard({ read: async () => { throw new Error("pas de /proc"); }, pollMs: 1, spacingMs: 5, log: {} });
  await Promise.all([guard.gate("a").then(() => order.push("a")), guard.gate("b").then(() => order.push("b"))]);
  assert.deepEqual(order, ["a", "b"]);
});

test("zone tendue : lancement immédiat ; critique : retenu puis lancé après l'attente maximale", async () => {
  const guard = new MemoryGuard({ read: async () => ({ availableMb: 2000, swapUsedRatio: 0.7 }), pollMs: 1, spacingMs: 1, maxWaitMs: 10_000, log: {} });
  const tight = await Promise.race([guard.gate("a").then(() => "lancé"), new Promise((r) => setTimeout(() => r("retenu"), 60))]);
  assert.equal(tight, "lancé");
  const critical = new MemoryGuard({ read: async () => ({ availableMb: 500, swapUsedRatio: 0 }), pollMs: 1, spacingMs: 1, maxWaitMs: 120, log: {} });
  const held = await Promise.race([critical.gate("b").then(() => "lancé"), new Promise((r) => setTimeout(() => r("retenu"), 40))]);
  assert.equal(held, "retenu");
  await critical.chain;
});
