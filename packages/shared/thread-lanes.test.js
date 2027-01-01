// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { threadLane, autoSettleCandidates, expiredSnoozes } from "./thread-lanes.js";

const NOW = Date.parse("2026-11-26T10:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const later = (ms) => new Date(NOW + ms).toISOString();
const working = { agentStatus: { state: "working" } };
const waiting = { agentStatus: { state: "waiting" } };

test("a question, an error or a request wakes the thread", () => {
  assert.equal(threadLane({ snoozedUntil: later(3600e3), snoozedAt: ago(9000), ...waiting }, { now: NOW }), "active");
  assert.equal(threadLane({ settledAt: ago(9000), agentStatus: { state: "error" } }, { now: NOW }), "active");
  assert.equal(threadLane({ settledAt: ago(9000), ...working }, { now: NOW }), "working");
  assert.equal(threadLane({ settledAt: ago(9000) }, { now: NOW, interactedAt: NOW - 10 }), "active");
  assert.equal(threadLane({ snoozedUntil: later(3600e3), snoozedAt: ago(9000) }, { now: NOW, interactedAt: NOW - 10 }), "active");
});

test("automatic settle rules", () => {
  const old = ago(8 * 86_400_000);
  const ids = autoSettleCandidates([
    { id: "old", activityAt: old }, { id: "fresh", activityAt: ago(1000) },
    { id: "pinned", favorite: true, activityAt: old }, { id: "never", autoSettle: "never", activityAt: old },
    { id: "busy", activityAt: old, ...working }, { id: "asks", activityAt: old, ...waiting },
    { id: "done", activityAt: old, settledAt: old }, { id: "mission", activityAt: old, autonomy: { enabled: true } },
  ], { days: 7, now: NOW });
  assert.deepEqual(ids, ["old"]);
  assert.deepEqual(autoSettleCandidates([{ id: "x", activityAt: old }], { days: 0, now: NOW }), []);
  assert.deepEqual(expiredSnoozes([{ id: "a", snoozedUntil: ago(1) }, { id: "b", snoozedUntil: later(1) }], NOW), ["a"]);
});
