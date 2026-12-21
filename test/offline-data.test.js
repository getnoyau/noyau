// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { latestSync, notesSnapshot, pendingChanges, todosSummary } from "../apps/web/src/offline/offline-data.js";

const today = "2026-11-26";

test("summaries count only what is still relevant today", () => {
  assert.deepEqual(todosSummary({ todos: [{ status: "todo", dueDate: "2026-11-25" }, { status: "done", dueDate: today }, { status: "review" }] }, today), { open: 2, today: 1 });
  assert.equal(todosSummary(null, today), null);
});

test("recent notes keep only a short excerpt and skip the trash", () => {
  const notes = notesSnapshot({ notes: [
    { id: "a", title: "Ancienne", snippet: "x".repeat(200), body: "secret", updatedAt: "2026-11-01" },
    { id: "b", title: "Récente", updatedAt: "2026-11-25" },
    { id: "c", title: "Corbeille", updatedAt: "2026-11-26", trashedAt: "2026-11-26" },
  ] });
  assert.deepEqual(notes.map((note) => note.id), ["b", "a"]);
  assert.equal(notes[1].snippet.length, 90);
  assert.ok(!("body" in notes[1]));
});

test("pending changes merge the request queue with Courses operations, newest first", () => {
  const items = pendingChanges([{ id: "1", path: "/api/todos/x", method: "patch", timestamp: "2026-11-26T08:00:00Z" }, { id: "2", path: "/api/todos", method: "POST", timestamp: "2026-11-26T09:00:00Z" }], [{ id: "g", type: "extra" }]);
  assert.deepEqual(items.map((item) => [item.id, item.kind, item.action]), [["2", "todo", "POST"], ["1", "todo", "PATCH"], ["g", "groceries", "extra"]]);
  assert.equal(latestSync([null, 1000, "1970-01-01T00:00:02Z"]), 2000);
  assert.equal(latestSync([null]), null);
});
