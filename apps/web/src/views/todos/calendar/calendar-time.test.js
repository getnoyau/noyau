// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { addDays, blockStart, daysFrom, layoutOverlaps, moveByKey, parseTime, snapMinutes, startOfWeek, toTime } from "./calendar-time.js";

test("weeks start on Monday and days cross months and clock changes", () => {
  assert.equal(startOfWeek("2026-12-20"), "2026-12-14");
  assert.equal(startOfWeek("2026-12-14"), "2026-12-14");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(daysFrom("2026-03-28", 3), ["2026-03-28", "2026-03-29", "2026-03-30"]);
});

test("times snap to 15 minutes and stay within the day", () => {
  assert.equal(parseTime("09:45"), 585);
  assert.equal(parseTime(null), null);
  assert.equal(toTime(snapMinutes(580)), "09:45");
  assert.equal(toTime(snapMinutes(-30)), "00:00");
  assert.equal(toTime(snapMinutes(5000)), "23:45");
  assert.equal(toTime(blockStart(parseTime("23:45"))), "23:00");
});

test("overlapping tasks cascade, the others keep the whole width", () => {
  const layout = layoutOverlaps([{ id: "a", minutes: 510 }, { id: "b", minutes: 555 }, { id: "c", minutes: 720 }]);
  assert.deepEqual(layout.get("a"), { left: 0, width: 1, isCascade: true });
  assert.deepEqual(layout.get("b"), { left: 0.3, width: 0.7, isCascade: true });
  assert.deepEqual(layout.get("c"), { left: 0, width: 1, isCascade: false });
});

test("tasks that start almost together sit side by side", () => {
  const layout = layoutOverlaps([{ id: "a", minutes: 540 }, { id: "b", minutes: 540 }]);
  assert.deepEqual(layout.get("a"), { left: 0, width: 0.5, isCascade: false });
  assert.deepEqual(layout.get("b"), { left: 0.5, width: 0.5, isCascade: false });
});

test("arrow keys move a task by day, by 15 minutes or by one hour", () => {
  const task = { dueDate: "2026-12-14", dueTime: "09:00" };
  assert.deepEqual(moveByKey(task, "ArrowRight"), { dueDate: "2026-12-15", dueTime: "09:00" });
  assert.deepEqual(moveByKey(task, "ArrowDown"), { dueDate: "2026-12-14", dueTime: "09:15" });
  assert.deepEqual(moveByKey(task, "ArrowUp", true), { dueDate: "2026-12-14", dueTime: "08:00" });
  assert.equal(moveByKey({ dueDate: "2026-12-14", dueTime: null }, "ArrowDown"), null);
  assert.equal(moveByKey(task, "Enter"), null);
});
