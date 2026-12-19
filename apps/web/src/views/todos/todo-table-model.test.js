// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { filterByTab, nextSort, pageButtons, searchTodos, sortTodos, toggleSelection, OPEN_TAB } from "./todo-table-model.js";

const COLUMNS = [{ id: "todo" }, { id: "doing" }, { id: "done" }];
const todo = (id, extra = {}) => ({ id, text: `Task ${id}`, status: "todo", activityAt: `2026-01-0${id}`, ...extra });
const ids = (list) => list.map((item) => item.id).join("");

test("tabs: open leaves out done tasks, a task of a deleted column counts as to do", () => {
  const items = [todo(1), todo(2, { status: "gone" }), todo(3, { status: "done" }), todo(4, { status: "doing" })];
  assert.equal(ids(filterByTab(items, OPEN_TAB, COLUMNS)), "124");
  assert.equal(ids(filterByTab(items, "todo", COLUMNS)), "12");
  assert.equal(ids(filterByTab(items, "done", COLUMNS)), "3");
});

test("search ignores accents and case, and needs every word", () => {
  const items = [todo(1, { text: "Réparer la connexion", key: "ATL-1" }), todo(2, { text: "Réparer le menu" })];
  assert.equal(ids(searchTodos(items, "reparer")), "12");
  assert.equal(ids(searchTodos(items, "atl REPARER")), "1");
  assert.equal(ids(searchTodos(items, "orbit", (item) => (item.id === 2 ? "Orbit" : ""))), "2");
});

test("sort: undated tasks stay last both ways, ties go to the most recent", () => {
  const items = [todo(1, { dueDate: "2026-02-02" }), todo(2), todo(3, { dueDate: "2026-02-01" }), todo(4)];
  assert.equal(ids(sortTodos(items, { key: "due", direction: "asc" }, COLUMNS)), "3142");
  assert.equal(ids(sortTodos(items, { key: "due", direction: "desc" }, COLUMNS)), "1342");
  const byPriority = [todo(1, { priority: "low" }), todo(2), todo(3, { priority: "high" })];
  assert.equal(ids(sortTodos(byPriority, { key: "priority", direction: "desc" }, COLUMNS)), "321");
  const byStatus = [todo(1, { status: "done" }), todo(2, { status: "doing" }), todo(3)];
  assert.equal(ids(sortTodos(byStatus, { key: "status", direction: "asc" }, COLUMNS)), "321");
});

test("a header starts at its useful end, then flips", () => {
  assert.deepEqual(nextSort({ key: "task", direction: "asc" }, "priority"), { key: "priority", direction: "desc" });
  assert.deepEqual(nextSort({ key: "priority", direction: "desc" }, "priority"), { key: "priority", direction: "asc" });
});

test("page buttons keep the ends and the neighbours", () => {
  assert.deepEqual(pageButtons(0, 3), [0, 1, 2]);
  assert.deepEqual(pageButtons(0, 12), [0, 1, 2, 3, 4, null, 11]);
  assert.deepEqual(pageButtons(5, 12), [0, null, 4, 5, 6, null, 11]);
  assert.deepEqual(pageButtons(11, 12), [0, null, 7, 8, 9, 10, 11]);
});

test("shift selects the whole range", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual([...toggleSelection(new Set(["a"]), order, "c", { anchor: "a", range: true })], ["a", "b", "c"]);
  assert.deepEqual([...toggleSelection(new Set(order), order, "b", { anchor: "d", range: true })], ["a"]);
  assert.deepEqual([...toggleSelection(new Set(), order, "d")], ["d"]);
});
