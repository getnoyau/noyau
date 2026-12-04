// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { cronToSchedule, joinInterval, scheduleToCron, splitInterval } from "../apps/web/src/automation-schedule.js";

test("plain schedules round-trip through cron", () => {
  for (const cron of ["0 9 * * *", "30 8 * * 1-5", "0 18 * * 1,3,5", "15 7 1 * *", "5 * * * *"]) {
    assert.equal(scheduleToCron(cronToSchedule(cron)), cron);
  }
  assert.equal(scheduleToCron({ frequency: "weekly", time: "10:00", days: [0, 1] }), "0 10 * * 1,0");
});

test("expressions without a plain equivalent stay advanced", () => {
  for (const cron of ["*/15 * * * *", "0 9 * 6 *", "0 9-17 * * *", "0 9 31 * *", "nonsense"]) assert.equal(cronToSchedule(cron), null);
});

test("intervals pick the largest whole unit", () => {
  assert.deepEqual(splitInterval(10080), { amount: 7, unit: "days" });
  assert.deepEqual(splitInterval(120), { amount: 2, unit: "hours" });
  assert.deepEqual(splitInterval(45), { amount: 45, unit: "minutes" });
  assert.equal(joinInterval(3, "hours"), 180);
});
