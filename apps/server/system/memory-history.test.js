// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { MemoryHistory } from "./memory-history.js";

const MINUTE = 60_000;

test("keeps one point a minute over the last hour", () => {
  let now = 0;
  const history = new MemoryHistory({ now: () => now });
  for (; now <= 90 * MINUTE; now += 15_000) history.record({ totalMb: 1000, availableMb: 400 });
  now = 90 * MINUTE;
  const points = history.list();
  assert.equal(points.length, 61);
  assert.deepEqual(points.at(-1), { at: 90 * MINUTE, percent: 60 });
  assert.equal(points[0].at, 30 * MINUTE);
});

test("ignores a failed reading and drops points that became old", () => {
  let now = 0;
  const history = new MemoryHistory({ now: () => now });
  history.record({ level: "ok" });
  assert.deepEqual(history.list(), []);
  history.record({ totalMb: 1000, availableMb: 100, machineAvailableMb: 500 });
  assert.equal(history.list()[0].percent, 50, "the machine's own figure, not the limit of Noyau's group");
  now = 61 * MINUTE;
  assert.deepEqual(history.list(), []);
});
