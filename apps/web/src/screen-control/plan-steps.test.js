// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { planStepCount } from "./plan-steps.js";

test("a plan's steps are counted from its numbers, else from its lines", () => {
  assert.equal(planStepCount("1. Open Settings\n2. Open Display\n3. Set 50 %"), 3);
  assert.equal(planStepCount("1. Open Settings 2. Pick version 14. 3) Save"), 3, "one line; a number inside a step is not one");
  assert.equal(planStepCount("Open Settings\n\nOpen Display"), 2);
  assert.equal(planStepCount(""), 0);
});
