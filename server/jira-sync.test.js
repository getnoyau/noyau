// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { adf, noyauStatus, noyauType, pickTransition } from "./jira-client.js";
import { syncJiraProject } from "./jira-sync.js";
import { TodoService } from "./todo-service.js";

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-jira-sync-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return new TodoService({ file: path.join(dir, "todos.md") });
}

const TRANSITIONS = [
  { id: "11", name: "À faire", to: { name: "To Do", statusCategory: { key: "new" } } },
  { id: "21", name: "Commencer", to: { name: "In Progress", statusCategory: { key: "indeterminate" } } },
  { id: "31", name: "Relecture", to: { name: "In Review", statusCategory: { key: "indeterminate" } } },
  { id: "41", name: "Terminer", to: { name: "Done", statusCategory: { key: "done" } } },
];

// In-memory Jira project with the same calls as jiraClient.
function fakeJira(issues) {
  const calls = [];
  let next = 100;
  const api = {
    issues: async () => issues.map((issue) => ({ ...issue })),
    create: async (projectKey, input) => { calls.push(["create", input.summary]); const key = `${projectKey}-${next += 1}`; issues.push({ key, summary: input.summary, status: "To Do", category: "new", type: "Story", url: `https://acme.test/browse/${key}` }); return { key, url: `https://acme.test/browse/${key}`, type: "feature" }; },
    transitions: async () => TRANSITIONS,
    transition: async (key, id) => { calls.push(["transition", key, id]); const step = TRANSITIONS.find((item) => item.id === id); Object.assign(issues.find((issue) => issue.key === key), { status: step.to.name, category: step.to.statusCategory.key }); },
    comment: async (key, text) => { calls.push(["comment", key, text]); },
  };
  return { api, calls, issues };
}

test("status mapping and transition choice follow the Jira categories", () => {
  assert.equal(noyauStatus({ category: "new", status: "To Do" }), "todo");
  assert.equal(noyauStatus({ category: "indeterminate", status: "In Progress" }, { doing: "doing" }), "doing");
  assert.equal(noyauStatus({ category: "indeterminate", status: "In Progress" }), "todo");
  assert.equal(noyauStatus({ category: "indeterminate", status: "In Review" }), "review");
  assert.equal(noyauStatus({ category: "done", status: "Done" }), "done");
  assert.equal(pickTransition(TRANSITIONS, "done").id, "41");
  assert.equal(pickTransition(TRANSITIONS, "review").id, "31");
  assert.equal(pickTransition(TRANSITIONS, "doing").id, "21");
  assert.equal(pickTransition(TRANSITIONS.slice(0, 2), "review"), null);
  assert.equal(noyauType("Bug"), "bug");
  assert.equal(noyauType("Story"), "feature");
  assert.equal(noyauType("Task"), "chore");
  assert.deepEqual(adf("a\nb").content.map((node) => node.content[0].text), ["a", "b"]);
});

test("sync imports open issues, creates new tasks in Jira and moves statuses both ways", async (t) => {
  const service = await fixture(t);
  const link = { projectKey: "PAY", linkedAt: new Date(Date.now() - 60_000).toISOString() };
  const jira = fakeJira([
    { key: "PAY-1", summary: "Fix the refund", status: "In Progress", category: "indeterminate", type: "Bug", url: "https://acme.test/browse/PAY-1" },
    { key: "PAY-2", summary: "Old closed issue", status: "Done", category: "done", type: "Task", url: "https://acme.test/browse/PAY-2" },
  ]);
  const old = (await service.add({ text: "Backlog task before the link", projectId: "p1" })).todo;
  await fs.writeFile(service.file, (await fs.readFile(service.file, "utf8")).replace(/"createdAt":"[^"]+"/, '"createdAt":"2020-01-01T00:00:00.000Z"'));

  // First pass: PAY-1 comes in, the closed issue does not, the old task stays local.
  let summary = await syncJiraProject({ projectId: "p1", link, api: jira.api, service, statuses: { review: "review" } });
  assert.deepEqual([summary.imported, summary.created, summary.errors.length], [1, 0, 0]);
  let todos = (await service.list()).todos;
  const imported = todos.find((todo) => todo.key === "PAY-1");
  assert.equal(imported.text, "Fix the refund");
  assert.equal(imported.type, "bug");
  assert.equal(imported.jira.url, "https://acme.test/browse/PAY-1");
  assert.ok(!todos.find((todo) => todo.id === old.id).jira, "a task from before the link is not pushed to Jira");

  // A task made after the link becomes PAY-101 and takes the key.
  const fresh = (await service.add({ text: "Add Apple Pay", projectId: "p1" })).todo;
  summary = await syncJiraProject({ projectId: "p1", link, api: jira.api, service, statuses: { review: "review" } });
  assert.equal(summary.created, 1);
  todos = (await service.list()).todos;
  assert.equal(todos.find((todo) => todo.id === fresh.id).key, "PAY-101");

  // Noyau moves PAY-1 to review and logs a lifecycle note: Jira gets the transition and the comment.
  await service.update(imported.id, { status: "review" });
  await service.addComment(imported.id, { text: "Fin de tour : 2 fichiers modifiés.", author: "Noyau", kind: "agent" });
  summary = await syncJiraProject({ projectId: "p1", link, api: jira.api, service, statuses: { review: "review" } });
  assert.deepEqual([summary.pushed, summary.commented], [1, 1]);
  assert.deepEqual(jira.calls.find((call) => call[0] === "transition"), ["transition", "PAY-1", "31"]);
  assert.match(jira.calls.find((call) => call[0] === "comment")[2], /Noyau \(Noyau\) : Fin de tour/);

  // Closed in Jira: Noyau follows, and the comment is not sent twice.
  Object.assign(jira.issues[0], { status: "Done", category: "done" });
  summary = await syncJiraProject({ projectId: "p1", link, api: jira.api, service, statuses: { review: "review" } });
  assert.deepEqual([summary.pulled, summary.commented], [1, 0]);
  todos = (await service.list()).todos;
  assert.equal(todos.find((todo) => todo.id === imported.id).status, "done");
  assert.equal(todos.length, 3, "nothing deleted, nothing duplicated");
});

test("a workflow without the wanted step is reported, not forced", async (t) => {
  const service = await fixture(t);
  const jira = fakeJira([{ key: "OPS-7", summary: "Rotate keys", status: "To Do", category: "new", type: "Task", url: "https://acme.test/browse/OPS-7" }]);
  jira.api.transitions = async () => TRANSITIONS.slice(0, 2);
  const link = { projectKey: "OPS", linkedAt: new Date().toISOString() };
  await syncJiraProject({ projectId: "p2", link, api: jira.api, service });
  const todo = (await service.list()).todos[0];
  await service.update(todo.id, { status: "review" });
  const summary = await syncJiraProject({ projectId: "p2", link, api: jira.api, service });
  assert.equal(summary.pushed, 0);
  const after = (await service.list()).todos[0];
  assert.equal(after.status, "review", "Noyau keeps its status");
  assert.match(after.jira.error, /Aucune transition Jira vers « À tester \/ valider »/);
});
