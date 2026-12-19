// SPDX-License-Identifier: AGPL-3.0-only
// Task folders follow their project: removed with it, and swept at start when an older deletion left them (fictitious profiles only).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { ATLAS, ORBIT, hasTmux, startServer } from "./test-support/real-server.js";

// The primary profile always uses the server's own task file, whatever its profile says.
const TASKS_FILE = "TO DO.md";
const heading = (name, id, projectId) => `## ${name} <!-- noyau:${JSON.stringify({ folderId: id, projectId })} -->`;

test("task folders of deleted projects are removed at start and on deletion", { skip: !hasTmux && "tmux missing", timeout: 180_000 }, async (t) => {
  const { alex, data } = await startServer(t, {
    prepare: ({ data: dir }) => fs.writeFile(path.join(dir, TASKS_FILE), [
      heading("Gone empty", "folder-a-aaaaaa", "project-gone-cccccc"), "",
      heading("Gone used", "folder-b-bbbbbb", "project-gone-dddddd"), "- [ ] Kept task", "",
      heading("Orbit", "folder-c-cccccc", ORBIT), "",
    ].join("\n")),
  });
  const file = path.join(data, TASKS_FILE);
  const deadline = Date.now() + 15_000;
  while ((await fs.readFile(file, "utf8")).includes("Gone empty") && Date.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, 100); });

  const names = async () => (await alex("GET", "/api/todos")).data.folders.map((folder) => folder.name).sort();
  assert.deepEqual(await names(), ["Atlas", "Gone used", "Orbit", "Sans dossier"]);

  const { todo } = (await alex("POST", "/api/todos", { json: { text: "Atlas task", projectId: ATLAS } })).data;
  assert.equal((await alex("DELETE", `/api/projects/${ORBIT}`)).status, 204);
  assert.equal((await alex("DELETE", `/api/projects/${ATLAS}`)).status, 204);
  assert.deepEqual(await names(), ["Gone used", "Sans dossier"]);
  const kept = (await alex("GET", "/api/todos")).data.todos.find((item) => item.id === todo.id);
  assert.deepEqual([kept.folderId, kept.projectId], ["root", null]);
});
