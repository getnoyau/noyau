// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProjectLayout, setTabShown, tabShown, toggleModuleTab, reorderVisible } from "./project-layout.js";

test("sections facultatives : visibles selon l'usage, sauf choix du profil", () => {
  const layout = normalizeProjectLayout({});
  assert.equal(tabShown(layout, "planning", false), false);
  assert.equal(tabShown(layout, "planning", true), true);
  assert.equal(tabShown(layout, "files", false), true);
  assert.equal(tabShown(setTabShown(layout, "budget", true), "budget", false), true);
  assert.equal(tabShown(setTabShown(layout, "modules", false), "modules", true), false);
});

test("sections : valeurs non booléennes ou inconnues ignorées, choix gardé en ajoutant un module", () => {
  const layout = normalizeProjectLayout({ sections: { planning: "oui", budget: true, files: false, __proto__: { x: 1 } } });
  assert.deepEqual(layout.sections, { budget: true });
  assert.deepEqual(toggleModuleTab(layout, "site", true).sections, { budget: true });
});

test("reorderVisible keeps hidden tabs in their slots", () => {
  const full = ["overview", "module:gone", "agents", "files", "chat"];
  assert.deepEqual(reorderVisible(full, ["files", "overview", "agents", "chat"]), ["files", "module:gone", "overview", "agents", "chat"]);
  assert.deepEqual(reorderVisible(full, ["overview", "agents", "files", "chat"]), full);
});
