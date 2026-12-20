// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { hasModuleTab, moduleTab, moveItem, normalizeProjectLayout, PROJECT_TABS, toggleModuleTab } from "../packages/shared/project-layout.js";

test("layout: order completed, unknown tabs ignored, tabbed modules kept", () => {
  const layout = normalizeProjectLayout({ order: ["chat", "evil", "chat", "module:m1", "overview", "module:m1"] });
  assert.deepEqual(layout.order, ["chat", "module:m1", "overview", ...PROJECT_TABS.filter((tab) => !["chat", "overview"].includes(tab))]);
  assert.deepEqual(normalizeProjectLayout(null).order, PROJECT_TABS);
});

test("legacy pins format: each module becomes a tab after its window", () => {
  const layout = normalizeProjectLayout({ order: ["overview", "chat"], pins: { overview: ["m1", "m2"], chat: ["m3"] } });
  assert.deepEqual(layout.order.slice(0, 5), ["overview", "module:m1", "module:m2", "chat", "module:m3"]);
});

test("add, remove a tabbed module; the order can change", () => {
  let layout = toggleModuleTab({}, "m1", true);
  assert.equal(layout.order.at(-1), moduleTab("m1"));
  assert.ok(hasModuleTab(layout, "m1"));
  layout = toggleModuleTab(layout, "m1", false);
  assert.ok(!hasModuleTab(layout, "m1"));
  assert.deepEqual(moveItem(["a", "b", "c"], "c", -1), ["a", "c", "b"]);
});

test("a layout saved with Planning keeps its place for Reports, not its visibility", () => {
  const layout = normalizeProjectLayout({ order: ["chat", "planning", "overview"], sections: { planning: false } });
  assert.deepEqual(layout.order.slice(0, 3), ["chat", "reports", "overview"]);
  assert.deepEqual(layout.sections, {});
  const renamed = normalizeProjectLayout({ order: ["chat", "dashboard", "overview"], sections: { dashboard: false } });
  assert.deepEqual(renamed.order.slice(0, 3), ["chat", "reports", "overview"]);
  assert.deepEqual(renamed.sections, { reports: false });
});
