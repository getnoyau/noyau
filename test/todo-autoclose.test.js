// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { finishedTodos } from "../apps/server/todo-autoclose.js";

const llm = (content) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test("a todo closes only with evidence quoted from the reply", async () => {
  const todos = [{ id: "a", text: "Corriger le bug" }, { id: "b", text: "Autre" }];
  const content = '{"done":[{"id":"a","evidence":"Bug corrigé"},{"id":"b","evidence":"jamais écrit"},{"id":"x","evidence":"Bug corrigé"}]}';
  assert.deepEqual(await finishedTodos({ todos, reply: "Bug  corrigé et déployé.", fetchImpl: llm(content) }), [{ id: "a", evidence: "Bug corrigé" }]);
});
