// SPDX-License-Identifier: AGPL-3.0-only
// Task lifecycle through the real server: agent dedupe, session link on take, settings and links (fictitious profiles only).
import assert from "node:assert/strict";
import test from "node:test";
import { agentToken } from "./agent-tokens.js";
import { ATLAS, hasTmux, startServer } from "./test-support/real-server.js";

test("an agent's task is tied to its session and never duplicated", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, anyone, master } = await startServer(t);
  const agent = anyone(agentToken(master, "atlas-agent"));
  const find = async (id) => (await alex("GET", "/api/todos")).data.todos.find((item) => item.id === id);

  const created = await agent("POST", "/api/todos", { json: { text: "Corriger le bouton de connexion mobile", projectId: ATLAS, start: true } });
  assert.equal(created.status, 201);
  assert.equal(created.data.todo.sessionId, "atlas-agent");
  assert.equal(created.data.todo.status, "doing");

  // Same request worded differently: no new task, a comment on the existing one.
  const again = await agent("POST", "/api/todos", { json: { text: "corriger bouton connexion sur mobile", projectId: ATLAS } });
  assert.equal(again.status, 200);
  assert.equal(again.data.linked, true);
  assert.equal(again.data.todo.id, created.data.todo.id);
  const stored = await find(created.data.todo.id);
  assert.match(stored.comments.at(-1).text, /Demande proche/);
  assert.equal(stored.sessionName, "Atlas agent");
  assert.equal((await alex("GET", "/api/todos")).data.todos.filter((item) => /connexion/i.test(item.text)).length, 1);

  // --force files a separate task on purpose.
  assert.equal((await agent("POST", "/api/todos", { json: { text: "corriger bouton connexion mobile", projectId: ATLAS, force: true } })).status, 201);

  // Taking a free task links the caller's session and puts it in progress.
  const free = (await alex("POST", "/api/todos", { json: { text: "Refaire la page d'accueil", projectId: ATLAS } })).data.todo;
  const taken = await agent("PATCH", `/api/todos/${free.id}`, { json: { claim: "Atlas agent", branch: "agent/accueil" } });
  assert.equal(taken.status, 200);
  assert.deepEqual([taken.data.todo.sessionId, taken.data.todo.status, taken.data.todo.branch], ["atlas-agent", "doing", "agent/accueil"]);

  // Report: commit and PR recorded; an agent cannot hand out ticket keys.
  const reported = await agent("PATCH", `/api/todos/${free.id}`, { json: { status: "review", commit: "abcdef1234", pr: { number: 42, url: "https://github.com/acme/atlas/pull/42" }, key: "ATL-9" } });
  assert.equal(reported.data.todo.commit, "abcdef1234");
  assert.equal(reported.data.todo.pr.number, 42);
  assert.equal(reported.data.todo.key, undefined);

  // A proposal is dismissed by the founder; validating clears it.
  const view = await alex("PATCH", "/api/todos/settings", { json: { staleDays: 3, autoClose: "off", defaultTaskMode: "tickets" } });
  assert.deepEqual(view.data.taskSettings, { defaultTaskMode: "tickets", staleDays: 3, autoClose: "off" });
  assert.equal((await alex("PATCH", "/api/todos/settings", { json: { staleDays: -1 } })).status, 400);
  assert.equal((await alex("PATCH", `/api/todos/${free.id}`, { json: { proposal: null, sessionId: null } })).data.todo.sessionId, undefined);
  assert.deepEqual(view.data.columns.map((column) => column.id), ["todo", "doing", "review", "done"]);
});
