// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { VoiceAssistant } from "./loop.js";
import { loadGroups } from "./registry.js";

const groups = await loadGroups();
const NOW = new Date("2026-12-21T10:00:00");
const known = { agents: [], projects: [{ id: "p1", name: "Harbor" }], pages: [] };
const tasks = [{ id: "t1", text: "Call the accountant", projectId: "p1", status: "todo" }, { id: "t2", text: "Order lanterns", status: "done" }];
const run = (reply) => new VoiceAssistant({ complete: async () => JSON.stringify(reply), groups, data: { tasks: async () => tasks }, deps: {}, now: () => NOW }).run("x", { known });

test("task_create proposes the create-task card, with the project and date resolved by the host", async () => {
  const { propose } = await run({ tool: "task_create", args: { text: "Send the invoice", project: "Harbor", date: "2026-12-22" } });
  assert.deepEqual(propose, { kind: "create-task", values: { text: "Send the invoice", projectId: "p1", projectName: "Harbor", dueDate: "2026-12-22" } });
  assert.equal((await run({ tool: "task_create", args: { text: "x y", date: "tomorrow" } })).propose.values.dueDate, null);
});

test("task_complete proposes only an open task found by its title", async () => {
  const { propose } = await run({ tool: "task_complete", args: { task: "accountant" } });
  assert.equal(propose.kind, "complete-task");
  assert.equal(propose.values.todoId, "t1");
  assert.notEqual((await run({ tool: "task_complete", args: { task: "lanterns" } })).propose?.values?.todoId, "t2");
});

test("reminder_create needs a future day and an HH:MM time", async () => {
  const { propose } = await run({ tool: "reminder_create", args: { title: "Call the bank", date: "2026-12-22", time: "09:00" } });
  assert.deepEqual(propose, { kind: "create-reminder", values: { title: "Call the bank", date: "2026-12-22", time: "09:00" } });
  assert.equal((await run({ tool: "reminder_create", args: { title: "x", date: "2026-12-20", time: "09:00" } })).propose, undefined);
  assert.equal((await run({ tool: "reminder_create", args: { title: "x", date: "2026-12-22", time: "9h" } })).propose, undefined);
});
