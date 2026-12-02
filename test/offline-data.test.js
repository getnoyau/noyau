// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { calendarSummary, groceriesSummary, latestSync, notesSnapshot, pendingChanges, todosSummary } from "../src/offline/offline-data.js";

const today = "2026-11-26";

test("summaries count only what is still relevant today", () => {
  assert.deepEqual(todosSummary({ todos: [{ status: "todo", dueDate: "2026-11-25" }, { status: "done", dueDate: today }, { status: "review" }] }, today), { open: 2, today: 1 });
  assert.equal(todosSummary(null, today), null);
  const calendar = calendarSummary({ events: [{ title: "Passé", start: "2026-11-20" }, { title: "Demain", start: "2026-11-27T09:00" }, { title: "Ce soir", start: "2026-11-26T19:00" }] }, today);
  assert.deepEqual(calendar, { today: 1, next: { title: "Ce soir", start: "2026-11-26T19:00" } });
  assert.deepEqual(groceriesSummary({ server: { plan: [{ status: "accepted", date: today }, { status: "rejected", date: today }, { status: "accepted", date: "2026-11-01" }] }, pending: [{}], lastSyncAt: null }, today), { meals: 1, pending: 1, lastSyncAt: null });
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
  const items = pendingChanges([{ id: "1", path: "/api/todos/x", method: "patch", timestamp: "2026-11-26T08:00:00Z" }, { id: "2", path: "/api/calendar/subscriptions", method: "POST", timestamp: "2026-11-26T09:00:00Z" }], [{ id: "g", type: "extra" }]);
  assert.deepEqual(items.map((item) => [item.id, item.kind, item.action]), [["2", "calendar", "POST"], ["1", "todo", "PATCH"], ["g", "groceries", "extra"]]);
  assert.equal(latestSync([null, 1000, "1970-01-01T00:00:02Z"]), 2000);
  assert.equal(latestSync([null]), null);
});

test("replayQueue sends follow-up edits of an offline task to the id the server returns", async () => {
  const { replayQueue } = await import("../src/offline/offline-queue.js");
  const sent = [];
  const send = async (item) => {
    sent.push(`${item.method} ${item.path} ${item.body || ""}`);
    if (item.path === "/api/todos/broken") return { ok: false };
    return { ok: true, json: async () => (item.method === "POST" ? { todo: { id: "todo-real" } } : {}) };
  };
  const queue = [
    { path: "/api/todos", method: "POST", body: JSON.stringify({ text: "Orbit" }), localId: "local-a" },
    { path: "/api/todos/local-a", method: "PATCH", body: JSON.stringify({ status: "done", id: "local-a" }) },
    { path: "/api/todos/broken", method: "DELETE" },
    { path: "/api/todos/other", method: "PATCH", profileId: "guest" },
  ];
  const { flushed, remaining } = await replayQueue(queue, { send, skip: (item) => item.profileId === "guest" });
  assert.equal(flushed, 2);
  assert.equal(sent[1], 'PATCH /api/todos/todo-real {"status":"done","id":"todo-real"}');
  assert.deepEqual(remaining.map((item) => item.path), ["/api/todos/broken", "/api/todos/other"]);
});
