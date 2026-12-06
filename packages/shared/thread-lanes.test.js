// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { threadLane, groupThreadLanes, applyThreadAction, previousFields, autoSettleCandidates, expiredSnoozes, rangeBetween } from "./thread-lanes.js";
import { DEFAULT_SNOOZE_PRESETS, parseSnooze, snoozeKey, snoozeKeys, wakeLabel } from "./snooze-time.js";

const NOW = Date.parse("2026-11-26T10:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const later = (ms) => new Date(NOW + ms).toISOString();
const working = { agentStatus: { state: "working" } };
const waiting = { agentStatus: { state: "waiting" } };

test("lane of a thread by pinned, working, snoozed and settled", () => {
  assert.equal(threadLane({ favorite: true, ...working }, { now: NOW }), "pinned");
  assert.equal(threadLane({ ...working }, { now: NOW }), "working");
  assert.equal(threadLane({ ...working }, { now: NOW, workingSection: false }), "active");
  assert.equal(threadLane({ agentStatus: { state: "available", subagents: 2 } }, { now: NOW }), "working");
  assert.equal(threadLane({ snoozedUntil: later(3600e3), snoozedAt: ago(1) }, { now: NOW }), "snoozed");
  assert.equal(threadLane({ snoozedUntil: ago(1) }, { now: NOW }), "active");
  assert.equal(threadLane({ settledAt: ago(5000) }, { now: NOW }), "settled");
});

test("a question, an error or a request wakes the thread", () => {
  assert.equal(threadLane({ snoozedUntil: later(3600e3), snoozedAt: ago(9000), ...waiting }, { now: NOW }), "active");
  assert.equal(threadLane({ settledAt: ago(9000), agentStatus: { state: "error" } }, { now: NOW }), "active");
  assert.equal(threadLane({ settledAt: ago(9000), ...working }, { now: NOW }), "working");
  assert.equal(threadLane({ settledAt: ago(9000) }, { now: NOW, interactedAt: NOW - 10 }), "active");
  assert.equal(threadLane({ snoozedUntil: later(3600e3), snoozedAt: ago(9000) }, { now: NOW, interactedAt: NOW - 10 }), "active");
});

test("section sorting", () => {
  const lanes = groupThreadLanes([
    { id: "a", favorite: true, threadRank: 2 }, { id: "b", favorite: true, threadRank: -1 },
    { id: "c", activityAt: ago(5000) }, { id: "d", activityAt: ago(10) },
    { id: "e", snoozedUntil: later(7200e3), snoozedAt: ago(1) }, { id: "f", snoozedUntil: later(3600e3), snoozedAt: ago(1) },
  ], { now: NOW });
  assert.deepEqual(lanes.pinned.map((s) => s.id), ["b", "a"]);
  assert.deepEqual(lanes.active.map((s) => s.id), ["d", "c"]);
  assert.deepEqual(lanes.snoozed.map((s) => s.id), ["f", "e"]);
});

test("actions and undo", () => {
  const current = { favorite: true, threadRank: 3, settledAt: null };
  const changes = applyThreadAction(current, { type: "settle" }, NOW);
  assert.equal(changes.favorite, false);
  assert.equal(changes.settledAt, new Date(NOW).toISOString());
  const previous = previousFields(current, changes);
  assert.deepEqual(applyThreadAction({}, { type: "restore", snapshot: previous }, NOW), previous);
  assert.equal(applyThreadAction({}, { type: "pin" }, NOW, [{ favorite: true, threadRank: -4 }]).threadRank, -5);
  assert.throws(() => applyThreadAction({}, { type: "snooze", until: NOW - 1 }, NOW));
  assert.equal(applyThreadAction({}, { type: "auto-settle", mode: "never" }, NOW).autoSettle, "never");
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

test("range for drag-to-settle", () => {
  assert.deepEqual(rangeBetween(["a", "b", "c", "d"], "c", "a"), ["a", "b", "c"]);
  assert.deepEqual(rangeBetween(["a"], "a", "z"), []);
});

test("parsing of snooze presets", () => {
  const now = new Date(2026, 10, 26, 10, 0).getTime(); // jeudi
  assert.equal(parseSnooze("3 heures", now), now + 3 * 3_600_000);
  assert.equal(parseSnooze("30 min", now), now + 30 * 60_000);
  assert.equal(parseSnooze("in 2 days", now), now + 2 * 86_400_000);
  assert.equal(parseSnooze("1,5 h", now), now + 1.5 * 3_600_000);
  assert.equal(parseSnooze("21:00", now), new Date(2026, 10, 26, 21, 0).getTime());
  assert.equal(parseSnooze("9h", now), new Date(2026, 10, 27, 9, 0).getTime());
  assert.equal(parseSnooze("demain 9:00", now), new Date(2026, 10, 27, 9, 0).getTime());
  assert.equal(parseSnooze("9:00 PM tomorrow", now), new Date(2026, 10, 27, 21, 0).getTime());
  assert.equal(parseSnooze("lundi 9:00", now), new Date(2026, 10, 30, 9, 0).getTime());
  assert.equal(parseSnooze("jeudi 8h", now), new Date(2026, 11, 3, 8, 0).getTime());
  assert.equal(parseSnooze("n'importe quoi", now), null);
  assert.equal(parseSnooze("25:00", now), null);
  assert.equal(wakeLabel(new Date(2026, 10, 27, 9, 0).getTime(), now), "demain 9:00");
});

test("presets stored as neutral keys, old French labels migrated", () => {
  const now = new Date(2026, 10, 26, 20, 0).getTime();
  assert.deepEqual(snoozeKeys(["1 heure", "3 heures", "ce soir 19:00", "demain 9:00", "lundi 9:00"]), DEFAULT_SNOOZE_PRESETS);
  assert.equal(snoozeKey("9:00 PM tomorrow"), "tomorrow 21:00");
  assert.equal(snoozeKey("dans 30 minutes"), "30 m");
  assert.equal(snoozeKey("1,5 h"), "1.5 h");
  assert.equal(snoozeKey("vendredi 14h"), "friday 14:00");
  assert.equal(snoozeKey("aujourd'hui 21:00"), "21:00");
  assert.equal(snoozeKey("n'importe quoi"), null);
  assert.deepEqual(snoozeKeys(["1 heure", "1 h", "?", ""]), ["1 h"]);
  for (const key of DEFAULT_SNOOZE_PRESETS) assert.equal(snoozeKey(key), key);
  assert.equal(parseSnooze("tonight 19:00", now), new Date(2026, 10, 27, 19, 0).getTime());
  assert.equal(parseSnooze("monday 9:00", now), parseSnooze("lundi 9:00", now));
});

test("the Noyau agent cannot be pinned: it already sits above every lane", () => {
  assert.throws(() => applyThreadAction({ core: true }, { type: "pin" }), /always stays on top/);
  assert.deepEqual(applyThreadAction({ core: true, favorite: true }, { type: "unpin" }), { favorite: false, threadRank: null });
});
