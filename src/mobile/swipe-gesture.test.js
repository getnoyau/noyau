// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { lockDirection, startsOnBackEdge, swipeDecision, swipeOffset, swipeThreshold } from "./swipe-gesture.js";

test("direction locks only after a clear first move", () => {
  assert.equal(lockDirection(3, 2), null);
  assert.equal(lockDirection(12, 4), "x");
  assert.equal(lockDirection(-5, 14), "y");
});

test("starts on the left edge are left to the iOS back gesture", () => {
  assert.equal(startsOnBackEdge(10), true);
  assert.equal(startsOnBackEdge(60), false);
});

test("threshold is 35 % of the row with a 72 px floor", () => {
  assert.equal(swipeThreshold(390), 136.5);
  assert.equal(swipeThreshold(150), 72);
});

test("offset follows the finger, then resists, and barely moves where no action exists", () => {
  assert.equal(swipeOffset(100, { width: 390 }), 100);
  assert.equal(swipeOffset(-334, { width: 390 }), -(234 + 25));
  assert.equal(swipeOffset(100, { width: 390, leading: false }), 15);
  assert.equal(swipeOffset(400, { width: 390, leading: false }), 24);
});

test("release commits past the threshold or on a quick flick in the same direction", () => {
  assert.equal(swipeDecision(150, 0.1, { width: 390 }), "leading");
  assert.equal(swipeDecision(-150, -0.1, { width: 390 }), "trailing");
  assert.equal(swipeDecision(60, 0.1, { width: 390 }), null);
  assert.equal(swipeDecision(-60, -0.9, { width: 390 }), "trailing");
  assert.equal(swipeDecision(60, -0.9, { width: 390 }), null);
  assert.equal(swipeDecision(200, 0, { width: 390, leading: false }), null);
});
