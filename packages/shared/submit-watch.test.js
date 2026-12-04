// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SUBMIT_WATCH, bannerHysteresis, countFreshChecks, submitWatch } from "./submit-watch.js";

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

test("server busy: a second try later, then the button; no answer: the button", () => {
  const busy = { "pending-1": { attempts: 1, lastAt: T0 + 10_000, outcome: "busy" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 12_000, idleSince: T0, tracks: busy }).auto, false);
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 19_000, idleSince: T0, tracks: busy }).auto, true);
  const twice = { "pending-1": { attempts: 2, lastAt: T0 + 19_000, outcome: "busy" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 28_000, idleSince: T0, tracks: twice }).stuck, true);
  const silent = { "pending-1": { attempts: 1, lastAt: T0 + 10_000, outcome: "" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 20_000, idleSince: T0, tracks: silent }).reason, "no-reply");
});

test("already visible in the terminal: give the transcript time, no duplicate", () => {
  const delivered = { "pending-1": { attempts: 1, lastAt: T0 + 10_000, outcome: "delivered" } };
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 60_000, idleSince: T0, tracks: delivered }).stuck, false);
  assert.equal(submitWatch([msg({ checks: 3 })], { now: T0 + 10_000 + SUBMIT_WATCH.deliveredGraceMs, idleSince: T0, tracks: delivered }).stuck, true);
});

test("unconfirmed input reported by the server: banner right away", () => {
  assert.equal(submitWatch([msg()], { now: T0 + 2000, unconfirmed: true }).reason, "unconfirmed");
});

test("hysteresis: appears after 1.5 s of blockage, delayed disappearance, immediate removal when the message arrives", () => {
  let state = bannerHysteresis({}, { stuck: true, hasItem: true, now: T0 });
  assert.equal(state.visible, false);
  assert.equal(bannerHysteresis(state, { stuck: false, hasItem: true, now: T0 + 1000 }).visible, false);
  state = bannerHysteresis(state, { stuck: true, hasItem: true, now: T0 + 1600 });
  assert.equal(state.visible, true);
  state = bannerHysteresis(state, { stuck: false, hasItem: true, now: T0 + 2000 });
  assert.equal(state.visible, true);
  assert.equal(bannerHysteresis(state, { stuck: true, hasItem: true, now: T0 + 3000 }).visible, true);
  assert.equal(bannerHysteresis(state, { stuck: false, hasItem: true, now: T0 + 5100 }).visible, false);
  assert.equal(bannerHysteresis(state, { stuck: false, hasItem: false, now: T0 + 2100 }).visible, false);
});

test("fresh reads: only a read started 3 s after the send counts", () => {
  const [early, late] = countFreshChecks([msg({ id: "a" }), msg({ id: "b", createdAt: T0 - 5000 })], T0 + 1000);
  assert.equal(early.checks, undefined);
  assert.equal(late.checks, 1);
});
