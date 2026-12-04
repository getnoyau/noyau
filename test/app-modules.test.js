// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { defaultModules, resolveModules, sanitizeModules } from "../apps/server/app-modules.js";

test("a fresh install shows only the essentials and the env lists adjust them", () => {
  assert.deepEqual(defaultModules("", ""), { projects: true, todos: true, calendar: false, groceries: false, budget: false, notes: true });
  assert.equal(defaultModules("todos", "").todos, false);
  assert.equal(defaultModules("notes", "").notes, false);
  assert.equal(defaultModules("", "groceries, budget").groceries, true);
  assert.equal(defaultModules("", "groceries, budget").calendar, false);
});

test("stored choices override defaults and unknown keys are ignored", () => {
  const current = resolveModules({ calendar: true, budget: true }, defaultModules("", ""));
  assert.equal(current.calendar, true);
  const next = sanitizeModules({ groceries: true, budget: false, hacker: true, todos: "no" }, current);
  assert.deepEqual(next, { projects: true, todos: true, calendar: true, groceries: true, budget: false, notes: true });
});
