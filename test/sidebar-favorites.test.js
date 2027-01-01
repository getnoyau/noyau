// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readPins, togglePin, writePins } from "../apps/web/src/mobile/nav-pins.js";
import { parseDisplay, splitViews, takePlace, toggleFavorite } from "../apps/web/src/shell/sidebar-favorites.js";

const ids = (list) => list.map((item) => item.id);
const views = (...names) => names.map((id) => ({ id }));
const all = views("dashboard", "projects", "todos", "missions", "plans", "plugin:a");

test("nothing chosen keeps the three usual views, without those the person had hidden", () => {
  const { favorites, more } = splitViews(all, { pins: null, hidden: ["todos"], view: "dashboard" });
  assert.deepEqual(ids(favorites), ["dashboard", "projects"]);
  assert.deepEqual(ids(more), ["missions", "plugin:a"]);
});

test("a quiet view comes back under More while it is open or waiting", () => {
  assert.deepEqual(ids(splitViews(all, { pins: [], hidden: [], view: "plans" }).more), ids(all));
  const waiting = all.map((item) => item.id === "plans" ? { ...item, badge: { count: 1 } } : item);
  assert.ok(ids(splitViews(waiting, { pins: [], hidden: [], view: null }).more).includes("plans"));
});

test("a favourite that is not offered any more is hidden, kept by later choices, and comes back", () => {
  const pins = ["plugin:a", "projects"];
  const without = splitViews(all.slice(0, 5), { pins, hidden: [], view: null });
  assert.deepEqual(ids(without.favorites), ["projects"]);
  const next = takePlace(toggleFavorite(without.chosen, "missions"), "missions", "projects");
  assert.deepEqual(ids(splitViews(all, { pins: next, hidden: [], view: null }).favorites), ["plugin:a", "missions", "projects"]);
});

test("an emptied sidebar stays empty, and the phone bar keeps its single pin", () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  const saved = { limit: 60, fallback: null, keepEmpty: true };
  assert.equal(readPins(storage, "desktop", saved), null);
  writePins([], storage, "desktop", saved);
  assert.deepEqual(readPins(storage, "desktop", saved), []);
  writePins(togglePin(["files"], "missions"), storage, "phone");
  assert.deepEqual(readPins(storage, "phone"), ["missions"]);
});

test("the saved layout is read, the icons of 0.403 included, and a value that is not offered falls back", () => {
  const list = { layout: "list", columns: 2, iconColumns: 0, hasNames: false, hasColors: false };
  for (const raw of [null, "", "list", "{", "[]", "7", '{"layout":"wall","columns":9,"iconColumns":"5","hasNames":"yes","hasColors":1}']) assert.deepEqual(parseDisplay(raw), list, String(raw));
  assert.deepEqual(parseDisplay("icons"), { ...list, layout: "icons" });
  const chosen = { layout: "columns", columns: 3, iconColumns: 5, hasNames: true, hasColors: true };
  assert.deepEqual(parseDisplay(JSON.stringify({ ...chosen, later: 1 })), chosen);
});
