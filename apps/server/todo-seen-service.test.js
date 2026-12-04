// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TodoSeenService } from "./todo-seen-service.js";

async function fixture() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-seen-"));
  const file = path.join(directory, "todo-seen.json");
  return { file, service: new TodoSeenService({ file }) };
}

test("a todo added manually by the user shows no notification badge", async () => {
  const { service } = await fixture();
  const userTodo = {
    id: "todo-user-1",
    text: "Tâche utilisateur",
    kind: "user",
    createdAt: new Date().toISOString(),
    activityAt: new Date().toISOString(),
    comments: [],
  };

  // Never seen (seenAt undefined): unread must be 0 for the user
  assert.equal(service.count(userTodo, undefined), 0);

  const decorated = service.decorate([userTodo], {});
  assert.equal(decorated[0].unread, 0);
});

test("a todo created by an AI or an agent shows a notification badge until seen", async () => {
  const { service } = await fixture();
  const now = new Date().toISOString();
  const agentTodo = {
    id: "todo-agent-1",
    text: "Tâche créée par l'agent",
    kind: "agent",
    createdAt: now,
    activityAt: now,
    comments: [],
  };

  // Not seen yet
  assert.equal(service.count(agentTodo, undefined), 1);

  // Marked as read
  await service.mark("profile-1", agentTodo.id, now);
  const seen = await service.seen("profile-1");
  assert.equal(service.count(agentTodo, seen[agentTodo.id]), 0);
});

test("only agent comments create unread notifications", async () => {
  const { service } = await fixture();
  const baseTime = new Date(Date.now() - 60_000).toISOString();
  const userCommentTime = new Date(Date.now() - 30_000).toISOString();
  const agentCommentTime = new Date().toISOString();

  const todo = {
    id: "todo-comments-1",
    text: "Discussion",
    kind: "user",
    createdAt: baseTime,
    comments: [
      { id: "c1", text: "Commentaire utilisateur", author: "Alex", kind: "user", createdAt: userCommentTime },
    ],
  };

  // A user comment after seenAt must not create a badge
  assert.equal(service.count(todo, baseTime), 0);

  // Adding an agent comment: creates 1 unread notification
  todo.comments.push({
    id: "c2",
    text: "Rapport agent terminé",
    author: "Antigravity",
    kind: "agent",
    createdAt: agentCommentTime,
  });
  assert.equal(service.count(todo, baseTime), 1);

  // Once read after the agent comment
  assert.equal(service.count(todo, agentCommentTime), 0);
});

test("a status or activity change without an agent comment creates no badge", async () => {
  const { service } = await fixture();
  const past = new Date(Date.now() - 60_000).toISOString();
  const recent = new Date().toISOString();

  const todo = {
    id: "todo-mod-1",
    text: "Tâche déplacée",
    kind: "user",
    createdAt: past,
    activityAt: recent,
    comments: [],
  };

  assert.equal(service.count(todo, past), 0);
});
