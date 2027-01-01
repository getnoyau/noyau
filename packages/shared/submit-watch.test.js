// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SUBMIT_WATCH, submitWatch } from "./submit-watch.js";

const T0 = 1_000_000;
const msg = (over = {}) => ({ id: "pending-1", text: "Corrige le test", createdAt: T0, ...over });

test("brief false positive: recent message, too few reads or agent that just worked, no retry and no banner", () => {
  assert.equal(submitWatch([msg({ checks: 2 })], { now: T0 + 5000, idleSince: T0 - 60_000 }).reason, "waiting");
  assert.equal(submitWatch([msg({ checks: 1 })], { now: T0 + 30_000, idleSince: T0 - 60_000 }).reason, "waiting");
  assert.equal(submitWatch([msg({ checks: 4 })], { now: T0 + 30_000, idleSince: T0 + 28_000 }).reason, "waiting");
  const working = submitWatch([msg({ checks: 9 })], { now: T0 + 400_000, working: true, idleSince: 0 });
  assert.equal(working.auto || working.stuck, false);
  assert.equal(submitWatch([msg({ queuedItem: true, checks: 9 })], { now: T0 + 400_000 }).item, null);
});

test("confirmed blockage: one automatic retry, no banner, then button only if it fails", () => {
  const base = { now: T0 + 10_000, idleSince: T0 - 1000 };
  const first = submitWatch([msg({ checks: 2 })], base);
  assert.deepEqual([first.auto, first.stuck], [true, false]);
  const tracks = { "pending-1": { attempts: 1, lastAt: T0 + 10_000, outcome: "enter" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { ...base, now: T0 + 15_000, tracks }).stuck, false);
  const failed = submitWatch([msg({ checks: 5 })], { ...base, now: T0 + 10_000 + SUBMIT_WATCH.manualAfterMs, tracks });
  assert.deepEqual([failed.auto, failed.stuck, failed.reason], [false, true, "auto-failed"]);
});

test("already visible in the terminal: give the transcript time, no duplicate", () => {
  const delivered = { "pending-1": { attempts: 1, lastAt: T0 + 10_000, outcome: "delivered" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 60_000, idleSince: T0, tracks: delivered }).stuck, false);
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 10_000 + SUBMIT_WATCH.deliveredGraceMs, idleSince: T0, tracks: delivered }).stuck, true);
});

test("unconfirmed input reported by the server: banner right away", () => {
  assert.equal(submitWatch([msg()], { now: T0 + 2000, unconfirmed: true }).reason, "unconfirmed");
});
