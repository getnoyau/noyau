// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { groupStages, hourTicks, laneSlots, nightWindow, partSlots, partStages, pauseBands } from "./plans-night.js";

const at = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();
const part = (id, state, extra = {}) => ({ id, title: id, dependsOn: [], state, startedAt: null, finishedAt: null, ...extra });
const window = { mode: "window", start: "23:00", end: "07:00" };

test("stages follow dependencies, cycles do not loop", () => {
  const parts = [part("a", "done"), part("b", "done", { dependsOn: ["a"] }), part("c", "running", { dependsOn: ["a"] }), part("d", "pending", { dependsOn: ["b", "c"] }), part("x", "pending", { dependsOn: ["y"] }), part("y", "pending", { dependsOn: ["x"] })];
  assert.deepEqual(partStages(parts).slice(0, 4), [0, 1, 1, 2]);
  assert.deepEqual(groupStages(parts.slice(0, 4)).map((group) => group.map((item) => item.part.id)), [["a"], ["b", "c"], ["d"]]);
});

test("the window of a running plan is the night it opened, a waiting plan shows the night ahead", () => {
  const now = at(8, 2, 40);
  const running = { state: "running", schedule: window, windowOpenedAt: at(7, 23, 4), parts: [] };
  assert.deepEqual(nightWindow(running, now), { start: at(7, 23), end: at(8, 7) });
  const waiting = { state: "waiting", resumeAt: at(8, 23), schedule: window, parts: [] };
  assert.deepEqual(nightWindow(waiting, at(8, 12)), { start: at(8, 23), end: at(9, 7) });
  const draft = { state: "draft", schedule: window, parts: [] };
  assert.deepEqual(nightWindow(draft, at(8, 12)), { start: at(8, 23), end: at(9, 7) });
  assert.equal(nightWindow({ state: "running", schedule: { mode: "now" }, parts: [] }, now), null);
});

test("slots show what ran, what runs up to now and an estimate for what comes next", () => {
  const now = at(8, 2, 40);
  const plan = { state: "running", schedule: window, windowOpenedAt: at(7, 23, 4), pauses: [{ at: at(8, 1, 55), reason: "quota", resumeAt: at(8, 2, 20) }], parts: [
    part("a", "done", { startedAt: at(7, 23, 4), finishedAt: at(8, 0, 34) }),
    part("b", "running", { dependsOn: ["a"], startedAt: at(8, 2, 20) }),
    part("c", "pending", { dependsOn: ["b"] }),
  ] };
  const night = nightWindow(plan, now);
  const slots = partSlots(plan, night, now);
  assert.deepEqual(slots.map((slot) => [slot.id, slot.planned]), [["a", false], ["b", false], ["c", true]]);
  assert.equal(slots[1].to, now);
  assert.equal(slots[2].from, now);
  assert.equal(slots[2].to, now + 90 * 60_000);
  assert.deepEqual(pauseBands(plan, night, now), [{ from: at(8, 1, 55), to: at(8, 2, 20), reason: "quota" }]);
  assert.equal(hourTicks(night).length, 9);
});

test("overlapping slots get their own lane", () => {
  const lanes = laneSlots([{ id: "a", from: 0, to: 10 }, { id: "b", from: 5, to: 15 }, { id: "c", from: 10, to: 20 }]);
  assert.deepEqual(lanes.map((slot) => slot.lane), [0, 1, 0]);
});
