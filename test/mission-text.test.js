// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { toggleMission } from "../packages/shared/mission-text.js";

test("suggestions accumulate, toggle off and respect the length limit", () => {
  const one = toggleMission("Ma note", "A");
  assert.equal(one, "Ma note\n\nA");
  const two = toggleMission(one, "B");
  assert.equal(two, "Ma note\n\nA\n\nB");
  assert.equal(toggleMission(two, "A"), "Ma note\n\nB");
  assert.equal(toggleMission("x".repeat(10), "y".repeat(10), 12), null);
});
