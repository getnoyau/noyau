// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { curveSegments, levelOf } from "./resources-math.js";

const MINUTE = 60_000;
const size = { width: 300, height: 100 };

test("the curve spans the hour, on a full scale", () => {
  const now = 60 * MINUTE;
  assert.deepEqual(curveSegments([{ at: 58 * MINUTE, percent: 50 }, { at: 59 * MINUTE, percent: 100 }, { at: now, percent: 0 }], { now, ...size }), [[[290, 50], [295, 0], [300, 100]]]);
});

test("a hole in the readings cuts the line; one point alone or an old one draws nothing", () => {
  const now = 100 * MINUTE;
  const at = (minute) => ({ at: minute * MINUTE, percent: 40 });
  assert.deepEqual(curveSegments([at(50), at(51), at(80), at(81)], { now, ...size }).map((line) => line.length), [2, 2]);
  assert.deepEqual(curveSegments([at(10), at(11), at(99)], { now, ...size }), []);
});

test("levels", () => {
  assert.deepEqual([levelOf(undefined), levelOf(69), levelOf(70), levelOf(85), levelOf(85, 80, 90)], ["idle", "ok", "warn", "alert", "warn"]);
});
