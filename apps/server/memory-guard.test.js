// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { MemoryGuard, memoryLevel } from "./memory-guard.js";

test("memory levels: margin, tight, critical", () => {
  assert.equal(memoryLevel({ availableMb: 6000, swapUsedRatio: 0.1 }), "ok");
  assert.equal(memoryLevel({ availableMb: 2000, swapUsedRatio: 0.1 }), "tight");
  assert.equal(memoryLevel({ availableMb: 4000, swapUsedRatio: 0.7 }), "tight");
  assert.equal(memoryLevel({ availableMb: 1000, swapUsedRatio: 0 }), "critical");
  assert.equal(memoryLevel({ availableMb: 2400, swapUsedRatio: 0.9 }), "critical");
});

test("launch held in critical zone only, hibernation requested during the wait", async () => {
  const readings = [{ availableMb: 900, swapUsedRatio: 0.9 }, { availableMb: 1000, swapUsedRatio: 0.5 }, { availableMb: 2000, swapUsedRatio: 0.2 }];
  const hibernated = [];
  const guard = new MemoryGuard({ read: async () => readings.shift() || { availableMb: 5000, swapUsedRatio: 0 }, pollMs: 1, spacingMs: 1, hibernate: async (state) => hibernated.push(state.level), log: {} });
  await guard.gate("a");
  assert.deepEqual(hibernated, ["critical", "critical"]);
  assert.equal(guard.waiting, 0);
});

test("serial launches and unreadable reading = no blocking", async () => {
  const order = [];
  const guard = new MemoryGuard({ read: async () => { throw new Error("pas de /proc"); }, pollMs: 1, spacingMs: 5, log: {} });
  await Promise.all([guard.gate("a").then(() => order.push("a")), guard.gate("b").then(() => order.push("b"))]);
  assert.deepEqual(order, ["a", "b"]);
});

test("tight zone: immediate launch; critical: held then launched after the maximum wait", async () => {
  const guard = new MemoryGuard({ read: async () => ({ availableMb: 2000, swapUsedRatio: 0.7 }), pollMs: 1, spacingMs: 1, maxWaitMs: 10_000, log: {} });
  const tight = await Promise.race([guard.gate("a").then(() => "lancé"), new Promise((r) => setTimeout(() => r("retenu"), 60))]);
  assert.equal(tight, "lancé");
  const critical = new MemoryGuard({ read: async () => ({ availableMb: 500, swapUsedRatio: 0 }), pollMs: 1, spacingMs: 1, maxWaitMs: 120, log: {} });
  const held = await Promise.race([critical.gate("b").then(() => "lancé"), new Promise((r) => setTimeout(() => r("retenu"), 40))]);
  assert.equal(held, "retenu");
  await critical.chain;
});

test("tick reports each pressure level change once, for the journal", async () => {
  const readings = [{ availableMb: 8000, swapUsedRatio: 0 }, { availableMb: 1000, swapUsedRatio: 0 }, { availableMb: 900, swapUsedRatio: 0 }, { availableMb: 9000, swapUsedRatio: 0 }];
  const changes = [];
  const guard = new MemoryGuard({ read: async () => readings.shift(), onLevel: (state, previous) => changes.push(`${previous}>${state.level}`), log: {} });
  for (let i = 0; i < 4; i += 1) await guard.tick();
  assert.deepEqual(changes, ["ok>critical", "critical>ok"]);
});

test("optional work is held during pressure and for a few minutes after", async () => {
  let memory = { availableMb: 8000, swapUsedRatio: 0 };
  let time = 0;
  const guard = new MemoryGuard({ read: async () => memory, now: () => time, recoveryMs: 1000, log: {} });
  assert.equal(await guard.holdsOptionalWork(), false);
  memory = { availableMb: 2000, swapUsedRatio: 0 };
  assert.equal(await guard.holdsOptionalWork(), true);
  memory = { availableMb: 8000, swapUsedRatio: 0 };
  time = 999;
  assert.equal(await guard.holdsOptionalWork(), true, "memory just came back");
  time = 1000;
  assert.equal(await guard.holdsOptionalWork(), false);
});
