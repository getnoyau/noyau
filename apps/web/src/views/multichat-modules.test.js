// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { availableModules, moduleItem } from "./multichat-modules.js";

const kinds = (list) => list.map((item) => item.kind);

test("every module shows for a developer with all workspace modules on", () => {
  assert.deepEqual(kinds(availableModules()), ["notes", "calendar", "board", "files", "browser", "terminal"]);
});

test("disabled workspace modules and the terminal for plain profiles are hidden", () => {
  assert.deepEqual(kinds(availableModules({ modules: { notes: false, todos: false }, technical: false })), ["files", "browser"]);
});

test("plugin pages become modules, the host's builtin pages do not", () => {
  const plugins = [{ id: "noyau-calendar", name: "Calendar", views: [{ id: "month", title: "Month", kind: "frame" }, { id: "home", kind: "builtin" }] }];
  const [plugin] = availableModules({ plugins }).filter((item) => item.kind === "plugin");
  assert.equal(plugin.view, "plugin:noyau-calendar/month");
  assert.equal(plugin.title, "Month");
  assert.deepEqual(moduleItem(plugin), { kind: "plugin", view: "plugin:noyau-calendar/month" });
  assert.deepEqual(moduleItem({ kind: "notes", icon: "note" }), { kind: "notes" });
});
