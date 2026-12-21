// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { PromptTriage } from "../apps/server/todos/prompt-triage.js";

const NOW = new Date().toISOString();
const QUIET_MS = 5 * 60_000;

function setup() {
  const asked = [];
  const updates = [];
  const todos = [
    { id: "menu", projectId: "shop", sessionId: "a", status: "doing", text: "Align the menu", createdAt: NOW },
    { id: "invoice", projectId: "shop", status: "todo", text: "Export invoices", createdAt: NOW },
  ];
  const triage = new PromptTriage({
    projects: { get: () => ({}) },
    profileService: { resolve: (id) => ({ id }) },
    primaryProfileId: "alex",
    taskLifecycle: { onTurnEnd: async () => [] },
    todosView: async () => ({ todos }),
    boardService: { settings: async () => ({}) },
    todoRuntime: async () => ({ profileId: "alex", todoService: { addComment: async (id, { text }) => updates.push([id, text]), update: async (id, change) => updates.push([id, change]) } }),
    aiFetch: async (_url, { body }) => {
      const { reponse } = JSON.parse(JSON.parse(body).messages[1].content);
      asked.push(reponse);
      const done = reponse.includes("Menu aligned") ? [{ id: "menu", evidence: "Menu aligned" }] : [];
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ done }) } }] }) };
    },
  });
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  return { triage, asked, updates, settle, end: (id, reply) => triage.settleTurnTodos(id, { projectId: "shop", name: "Atlas" }, reply) };
}

test("the turns an agent ends in a row are checked with one model call, and none is lost", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { asked, updates, settle, end } = setup();
  await end("a", "Reading the menu code.");
  t.mock.timers.tick(QUIET_MS - 1);
  await end("a", "Menu aligned.");
  await end("b", "Nothing to report.");
  t.mock.timers.tick(QUIET_MS - 1);
  await settle();
  assert.deepEqual(asked, [], "still within the quiet time of the last turn");
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(asked, ["Reading the menu code.\n\nMenu aligned.", "Nothing to report."], "one call per agent");
  assert.ok(updates.some(([id, change]) => id === "menu" && String(change).includes("Menu aligned")));
});

test("replies too long for one check are checked separately instead of being cut", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { asked, settle, end } = setup();
  await end("a", `Menu aligned. ${"x".repeat(6000)}`);
  await end("a", "y".repeat(6000));
  await settle();
  assert.equal(asked.length, 1, "the first one leaves at once");
  t.mock.timers.tick(QUIET_MS);
  await settle();
  assert.deepEqual(asked.map((text) => text.length), [6014, 6000]);
});
