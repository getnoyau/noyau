// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { arrangeNav, moveNav, readNavLayout, NAV_LAYOUT_KEY } from "./nav-layout.js";

const items = ["dashboard", "projects", "todos", "notes"].map((id) => ({ id }));
const store = (value) => ({ getItem: (key) => (key === NAV_LAYOUT_KEY ? value : null) });

test("readNavLayout tolère l'absent, le corrompu et les valeurs hostiles", () => {
  assert.deepEqual(readNavLayout(store(null)), { order: [], hidden: [] });
  assert.deepEqual(readNavLayout(store("{pas du json")), { order: [], hidden: [] });
  assert.deepEqual(readNavLayout(store(JSON.stringify({ order: ["notes", "notes", 3, "x".repeat(200)], hidden: "todos" }))), { order: ["notes"], hidden: [] });
});

test("arrangeNav suit l'ordre choisi et garde les rubriques nouvelles à leur place, à la suite", () => {
  assert.deepEqual(arrangeNav(items, { order: ["notes", "dashboard"], hidden: [] }).map((item) => item.id), ["notes", "dashboard", "projects", "todos"]);
  assert.deepEqual(arrangeNav(items, { order: ["absent", "todos"], hidden: [] }).map((item) => item.id), ["todos", "dashboard", "projects", "notes"]);
});

test("moveNav déplace d'un cran et s'arrête aux bords", () => {
  const ids = items.map((item) => item.id);
  assert.deepEqual(moveNav(ids, "todos", -1), ["dashboard", "todos", "projects", "notes"]);
  assert.deepEqual(moveNav(ids, "dashboard", 3), ["projects", "todos", "notes", "dashboard"]);
  assert.equal(moveNav(ids, "dashboard", -1), ids);
  assert.equal(moveNav(ids, "absent", 1), ids);
});
