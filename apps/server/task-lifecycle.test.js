// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TodoService } from "./todo-service.js";
import { BoardService } from "./board-service.js";
import { TaskLifecycle } from "./task-lifecycle.js";

async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-lifecycle-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const service = new TodoService({ file: path.join(directory, "alex.md") });
  const boards = new BoardService();
  if (options.autoClose) await boards.setOptions("alex", { autoClose: options.autoClose });
  const lifecycle = new TaskLifecycle({
    lists: async () => [{ profileId: "alex", service }],
    settings: (profileId) => boards.settings(profileId),
    ...options.deps,
  });
  return { service, boards, lifecycle };
}

const task = async (service, text, links = {}, status = "todo") => (await service.add({ text, status, links })).todo;
const byId = async (service, id) => (await service.list()).todos.find((todo) => todo.id === id);

test("PR closed without merge: the task stays open", async (t) => {
  const { service, lifecycle } = await fixture(t);
  const mine = await task(service, "Corriger le bouton", { sessionId: "s-1", pr: { number: 4 } }, "review");
  await lifecycle.onPrState("s-1", 4, "CLOSED");
  const after = await byId(service, mine.id);
  assert.equal(after.status, "review");
  assert.equal(after.pr.state, "CLOSED");
});
