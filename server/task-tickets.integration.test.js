// SPDX-License-Identifier: AGPL-3.0-only
// Tickets mode through the real server: keys, per-project settings, and an agent started on its ticket's branch (fictitious profiles only).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ATLAS, ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test" } }).trim();

test("a tickets project keys its tasks and starts agents on the ticket branch", { skip: !hasTmux && "tmux missing", timeout: 120_000 }, async (t) => {
  let repo;
  const { alex } = await startServer(t, {
    prepare: async ({ dir }) => {
      repo = path.join(dir, "orbit");
      await fs.mkdir(repo);
      git(repo, "init", "-q", "-b", "main");
      await fs.writeFile(path.join(repo, "README.md"), "atlas\n");
      git(repo, "add", ".");
      git(repo, "commit", "-qm", "init");
    },
  });
  const todos = async () => (await alex("GET", "/api/todos")).data;

  // Existing tasks stay as they are in Kanban mode, then get keys in creation order once the project switches.
  const first = (await alex("POST", "/api/todos", { json: { text: "Réparer la connexion", projectId: ORBIT } })).data.todo;
  const second = (await alex("POST", "/api/todos", { json: { text: "Ajouter un export CSV", projectId: ORBIT } })).data.todo;
  const other = (await alex("POST", "/api/todos", { json: { text: "Tâche Atlas", projectId: ATLAS } })).data.todo;
  assert.equal(first.key, undefined);

  assert.equal((await alex("PATCH", `/api/projects/${ORBIT}`, { json: { ticketPrefix: "1x" } })).status, 400);
  // A Kanban project whose folder is a Git repository is flagged so the Tasks view can suggest Tickets.
  await alex("PATCH", `/api/projects/${ORBIT}`, { json: { rootPath: repo } });
  assert.deepEqual([(await todos()).projectTasks[ORBIT].mode, (await todos()).projectTasks[ORBIT].codeRepo], ["kanban", true]);
  // Orbit is private: its git runs on the host, a shared project's folder goes through the member sandbox.
  const project = (await alex("PATCH", `/api/projects/${ORBIT}`, { json: { taskMode: "tickets", ticketPrefix: "orb", rootPath: repo } })).data.project;
  assert.deepEqual([project.taskMode, project.ticketPrefix], ["tickets", "ORB"]);

  let view = await todos();
  const keyOf = (id) => view.todos.find((item) => item.id === id)?.key;
  assert.deepEqual([keyOf(first.id), keyOf(second.id), keyOf(other.id)], ["ORB-1", "ORB-2", undefined]);
  assert.deepEqual(view.projectTasks[ORBIT], { mode: "tickets", prefix: "ORB", backend: "noyau", codeRepo: true });
  assert.equal(view.projectTasks[ATLAS].mode, "kanban");

  // A new task is answered with its key and keeps the type it was filed with.
  const third = (await alex("POST", "/api/todos", { json: { text: "Nettoyer les logs", projectId: ORBIT, type: "chore" } })).data.todo;
  assert.deepEqual([third.key, third.type], ["ORB-3", "chore"]);

  // Starting an agent on a ticket: worktree on the ticket branch, task in progress and tied to the agent.
  const started = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Connexion", todoId: first.id, worktree: true } });
  assert.equal(started.status, 201, JSON.stringify(started.data));
  assert.equal(started.data.worktree.branch, "ORB-1-reparer-la-connexion");
  assert.equal(git(started.data.worktree.path, "rev-parse", "--abbrev-ref", "HEAD"), "ORB-1-reparer-la-connexion");
  view = await todos();
  const ticket = view.todos.find((item) => item.id === first.id);
  assert.deepEqual([ticket.sessionId, ticket.status, ticket.branch], [started.data.session.id, "doing", "ORB-1-reparer-la-connexion"]);

  // A ticket from another project is refused.
  assert.equal((await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "x", todoId: other.id, projectId: ORBIT } })).status, 400);
  await alex("DELETE", `/api/sessions/${started.data.session.id}`).catch(() => {});
});
