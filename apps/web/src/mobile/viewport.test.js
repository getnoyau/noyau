// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardMetrics } from "./viewport.js";

test("iOS: visualViewport shrinks, innerHeight unchanged -> keyboard open, inset = keyboard height", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 844, visualHeight: 508, offsetTop: 0, focused: true });
  assert.equal(m.open, true);
  assert.equal(m.height, 508);
  assert.equal(m.inset, 336);
});

test("Android adjustResize: innerHeight shrinks too -> the closed-keyboard reference stays 844", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 520, visualHeight: 520, focused: true });
  assert.equal(m.open, true);
  assert.equal(m.baseline, 844);
});
