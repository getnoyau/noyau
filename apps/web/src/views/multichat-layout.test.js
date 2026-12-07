// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSlots, placeAgent, slotCount } from "./multichat-layout.js";

const known = new Set(["a", "b", "c", "d"]);

test("slot count follows the preset, unknown presets fall back to 2x2", () => {
  assert.equal(slotCount("3x3"), 9);
  assert.equal(slotCount("1x3"), 3);
  assert.equal(slotCount("nope"), 4);
});

test("fitSlots drops deleted agents and pads the grid", () => {
  assert.deepEqual(fitSlots(["a", "gone", null], "2x2", known), ["a", null, null, null]);
});

test("a smaller grid keeps placed agents in its free slots before dropping any", () => {
  assert.deepEqual(fitSlots(["a", null, null, "b"], "1x2", known), ["a", "b"]);
  assert.deepEqual(fitSlots(["a", "b", "c", "d"], "1x3", known), ["a", "b", "c"]);
});

test("placeAgent fills the first free slot, or a given one, and never duplicates", () => {
  assert.deepEqual(placeAgent(["a", null, null], "b"), ["a", "b", null]);
  assert.deepEqual(placeAgent(["a", "b", null], "a", 2), [null, "b", "a"]);
  const full = ["a", "b"];
  assert.equal(placeAgent(full, "c"), full);
});
