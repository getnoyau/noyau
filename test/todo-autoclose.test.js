// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { autoCloseCandidates, finishedTodos } from "../apps/server/todo-autoclose.js";

const now = Date.parse("2026-11-01T12:00:00Z");
const fresh = "2026-10-30T12:00:00Z";
const llm = (content) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test("only recent open todos of the same project are candidates", () => {
  const todos = [
    { id: "a", projectId: "p", status: "todo", createdAt: fresh },
    { id: "b", projectId: "p", status: "done", createdAt: fresh },
    { id: "c", projectId: "q", status: "todo", createdAt: fresh },
    { id: "d", projectId: "p", status: "todo", createdAt: "2026-01-01T00:00:00Z" },
  ];
  assert.deepEqual(autoCloseCandidates(todos, "p", now).map((todo) => todo.id), ["a"]);
});

test("a todo closes only with evidence quoted from the reply", async () => {
  const todos = [{ id: "a", text: "Corriger le bug" }, { id: "b", text: "Autre" }];
  const content = '{"done":[{"id":"a","evidence":"Bug corrigé"},{"id":"b","evidence":"jamais écrit"},{"id":"x","evidence":"Bug corrigé"}]}';
  assert.deepEqual(await finishedTodos({ todos, reply: "Bug  corrigé et déployé.", fetchImpl: llm(content) }), [{ id: "a", evidence: "Bug corrigé" }]);
});

test("the model is asked only when the reply declares a task delivered, and only about the tasks it may be", async () => {
  const sent = [];
  const fetchImpl = async (_url, { body }) => {
    sent.push(JSON.parse(JSON.parse(body).messages[1].content).taches.map((task) => task.id));
    return llm('{"done":[]}')();
  };
  const todos = [{ id: "menu", text: "Align the mobile menu buttons" }, { id: "invoice", text: "Export invoices as CSV" }];
  const ask = (reply, list = todos) => finishedTodos({ todos: list, reply, fetchImpl });
  await ask("I am still reading the mobile menu code.");
  await ask("Fixed the login page.");
  await ask("Tests are done.\nThe mobile menu is next.");
  assert.deepEqual(sent, [], "nothing delivered, or nothing that names a task: no call");
  await ask("The mobile menu is fixed and deployed.");
  await ask("Le menu mobile est corrigé.");
  assert.deepEqual(sent, [["menu"], ["menu"]]);
  await ask("Terminé, tout est poussé.", [...todos, { id: "mine", text: "Refonte du tableau", sessionId: "s1" }]);
  assert.deepEqual(sent[2], ["mine"], "a task linked to this agent is always checked once something is delivered");
});
