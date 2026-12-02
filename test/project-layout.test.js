// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { hasModuleTab, moduleTab, moveItem, normalizeProjectLayout, PROJECT_TABS, toggleModuleTab } from "../shared/project-layout.js";

test("disposition: ordre complété, onglets inconnus ignorés, modules en onglets gardés", () => {
  const layout = normalizeProjectLayout({ order: ["chat", "evil", "chat", "module:m1", "overview", "module:m1"] });
  assert.deepEqual(layout.order, ["chat", "module:m1", "overview", ...PROJECT_TABS.filter((tab) => !["chat", "overview"].includes(tab))]);
  assert.deepEqual(normalizeProjectLayout(null).order, PROJECT_TABS);
});

test("ancien format épingles: chaque module devient un onglet après sa fenêtre", () => {
  const layout = normalizeProjectLayout({ order: ["overview", "chat"], pins: { overview: ["m1", "m2"], chat: ["m3"] } });
  assert.deepEqual(layout.order.slice(0, 5), ["overview", "module:m1", "module:m2", "chat", "module:m3"]);
});

test("ajouter, retirer un module en onglet; l'ordre se change", () => {
  let layout = toggleModuleTab({}, "m1", true);
  assert.equal(layout.order.at(-1), moduleTab("m1"));
  assert.ok(hasModuleTab(layout, "m1"));
  layout = toggleModuleTab(layout, "m1", false);
  assert.ok(!hasModuleTab(layout, "m1"));
  assert.deepEqual(moveItem(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
});
