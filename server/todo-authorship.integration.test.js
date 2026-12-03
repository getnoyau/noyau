// SPDX-License-Identifier: AGPL-3.0-only
// A person's tasks and comments are credited to their own profile, never to a name they choose (fictitious profiles only).
import assert from "node:assert/strict";
import test from "node:test";
import { ATLAS, hasTmux, startServer } from "./test-support/real-server.js";

test("task and comment authors come from the caller, not the request body", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, sam } = await startServer(t);
  // The local LLM corrector may punctuate "Ship it": authorship is what this test checks, not wording.
  for (const caller of [alex, sam]) assert.equal((await caller("PATCH", "/api/todos/settings", { json: { correction: false } })).status, 200);
  const task = (await alex("POST", "/api/todos", { json: { text: "Atlas review", projectId: ATLAS } })).data.todo;
  assert.ok(task?.id);
  const comments = async () => (await alex("GET", "/api/todos")).data.todos.find((item) => item.id === task.id).comments;

  // The machine key (local agent CLIs) may still label an agent comment.
  assert.equal((await alex("POST", `/api/todos/${task.id}/comments`, { json: { text: "Lint passes", authorKind: "agent", author: "Bot" } })).status, 201);
  assert.equal((await alex("POST", `/api/todos/${task.id}/comments`, { json: { text: "Ship it" } })).status, 201);

  // Sam writes to Atlas but cannot speak as Alex or as an agent.
  assert.equal((await sam("POST", `/api/todos/${task.id}/comments`, { json: { text: "Approved", authorKind: "agent", author: "Alex" } })).status, 201);
  let list = await comments();
  assert.deepEqual(list.map((item) => [item.author, item.kind]), [["Bot", "agent"], ["Alex", "user"], ["Sam", "user"]]);

  // Rewriting the comment list keeps every existing author; a new entry is credited to the caller.
  const forged = list.map((item) => ({ ...item, author: "Alex", kind: "agent", createdAt: "2020-01-01T00:00:00.000Z" }));
  forged.push({ text: "Added by hand", author: "Alex", kind: "agent" });
  assert.equal((await sam("PATCH", `/api/todos/${task.id}`, { json: { comments: forged } })).status, 200);
  list = await comments();
  assert.deepEqual(list.map((item) => [item.text, item.author, item.kind]), [["Lint passes", "Bot", "agent"], ["Ship it", "Alex", "user"], ["Approved", "Sam", "user"], ["Added by hand", "Sam", "user"]]);
  assert.ok(list.every((item) => !item.createdAt.startsWith("2020")));

  const own = (await sam("POST", "/api/todos", { json: { text: "Sam task", projectId: ATLAS, authorKind: "agent", author: "Alex" } })).data.todo;
  const stored = (await alex("GET", "/api/todos")).data.todos.find((item) => item.id === own.id);
  assert.equal(stored.author, "Sam");
  assert.notEqual(stored.kind, "agent");
});
