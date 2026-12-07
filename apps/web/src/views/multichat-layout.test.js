// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitSlots, itemKey, normalizeItem, placeAgent, placeItem, slotCount, updateSlot } from "./multichat-layout.js";

const known = new Set(["a", "b", "c", "d"]);
const agent = (id) => ({ kind: "agent", id });

test("slot count follows the preset, unknown presets fall back to 2x2", () => {
  assert.equal(slotCount("3x3"), 9);
  assert.equal(slotCount("1x3"), 3);
  assert.equal(slotCount("nope"), 4);
});

test("saved bare agent ids become agent items; unknown kinds are dropped", () => {
  assert.deepEqual(normalizeItem("a"), agent("a"));
  assert.equal(normalizeItem({ kind: "spreadsheet" }), null);
  assert.equal(normalizeItem({ kind: "plugin" }), null);
  assert.deepEqual(normalizeItem({ kind: "notes", noteId: "n1" }), { kind: "notes", noteId: "n1" });
});

test("fitSlots drops deleted agents, keeps modules and pads the grid", () => {
  assert.deepEqual(fitSlots(["a", "gone", { kind: "calendar" }], "2x2", known), [agent("a"), null, { kind: "calendar" }, null]);
});

test("a smaller grid keeps placed content in its free slots before dropping any", () => {
  assert.deepEqual(fitSlots(["a", null, null, { kind: "board" }], "1x2", known), [agent("a"), { kind: "board" }]);
  assert.deepEqual(fitSlots(["a", "b", "c", "d"], "1x3", known), [agent("a"), agent("b"), agent("c")]);
});

test("placeAgent fills the first free slot, or a given one, and never duplicates", () => {
  assert.deepEqual(placeAgent([agent("a"), null, null], "b"), [agent("a"), agent("b"), null]);
  assert.deepEqual(placeAgent([agent("a"), agent("b"), null], "a", 2), [null, agent("b"), agent("a")]);
  const full = [agent("a"), agent("b")];
  assert.equal(placeAgent(full, "c"), full);
});

test("modules of the same kind can sit side by side when bound to different content", () => {
  const two = placeItem(placeItem([null, null, null], { kind: "notes", noteId: "n1" }), { kind: "notes", noteId: "n2" });
  assert.deepEqual(two.map(itemKey), ["notes:n1", "notes:n2", ""]);
  // The same calendar dropped again moves instead of duplicating.
  const moved = placeItem([{ kind: "calendar" }, null], { kind: "calendar" }, 1);
  assert.deepEqual(moved, [null, { kind: "calendar" }]);
  // Two file panes still waiting for a project both stay.
  assert.deepEqual(placeItem([{ kind: "files" }, null], { kind: "files" }), [{ kind: "files" }, { kind: "files" }]);
});

test("updateSlot binds a module to its content", () => {
  assert.deepEqual(updateSlot([{ kind: "files" }, null], 0, { projectId: "p" }), [{ kind: "files", projectId: "p" }, null]);
  assert.deepEqual(updateSlot([null], 0, { projectId: "p" }), [null]);
});
