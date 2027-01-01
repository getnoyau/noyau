// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { closesSheet } from "./use-sheet-swipe.js";

test("sheet swipe: a long pull or a quick flick closes, a small or slow one does not", () => {
  assert.equal(closesSheet(90, 900), true);
  assert.equal(closesSheet(40, 60), true);
  assert.equal(closesSheet(40, 400), false);
  assert.equal(closesSheet(10, 5), false);
});
