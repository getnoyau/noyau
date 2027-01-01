// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TodoService, parseDocument } from "./todo-service.js";

async function fixture(content) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-todos-"));
  const file = path.join(directory, "TO DO.md");
  await fs.writeFile(file, content);
  return { file, service: new TodoService({ file }) };
}

test("todo service preserves Obsidian prose and syncs task metadata", async () => {
  const { file, service } = await fixture("# Notes\n\n- Texte libre\n\n- [ ] Première tâche\n- [x] Déjà faite\n");
  const { todos } = await service.list();
  assert.equal(todos.length, 2);
  assert.match(await fs.readFile(file, "utf8"), /# Notes[\s\S]*<!-- noyau:/);

  await service.update(todos[0].id, { dueDate: "2026-08-27", projectId: "project-atlas" });
  await service.move(todos[1].id, "up");
  const document = parseDocument(await fs.readFile(file, "utf8"));
  assert.equal(document.tasks[0].text, "Déjà faite");
  assert.equal(document.tasks[1].dueDate, "2026-08-27");
  assert.equal(document.tasks[1].projectId, "project-atlas");
});

test("each project gets its folder and tasks follow their project", async () => {
  const { service } = await fixture("- [ ] Ranger bureau\n");
  const synced = await service.syncProjectFolders([{ id: "project-noyau", name: "Noyau" }, { id: "project-jardin", name: "Jardin" }]);
  assert.deepEqual(synced.folders.map((folder) => folder.name), ["Noyau", "Jardin", "Sans dossier"]);

  const jardin = synced.folders.find((folder) => folder.projectId === "project-jardin");
  const moved = await service.update(synced.todos[0].id, { projectId: "project-jardin" });
  assert.equal(moved.todo.folderId, jardin.id);

  // Renaming the project renames its folder, without recreating a duplicate.
  const renamed = await service.syncProjectFolders([{ id: "project-noyau", name: "Noyau" }, { id: "project-jardin", name: "Potager" }]);
  assert.equal(renamed.folders.filter((folder) => folder.projectId === "project-jardin").length, 1);
  assert.equal(renamed.folders.find((folder) => folder.projectId === "project-jardin").name, "Potager");
});

test("a vanished todo file is restored from the copy left by the previous write", async () => {
  const tasks = Array.from({ length: 30 }, (_, index) => `- [ ] Tâche ${index}`).join("\n");
  const { file, service } = await fixture(`# Todo\n\n${tasks}\n`);
  await service.add({ text: "Nouvelle" });
  await fs.writeFile(`${file}.noyau-tmp`, await fs.readFile(file, "utf8"));
  await fs.rm(file);
  const { todos } = await service.list();
  assert.equal(todos.length, 31);
  assert.match(await fs.readFile(file, "utf8"), /Nouvelle/);
});

test("a write that would lose almost all tasks is refused", async () => {
  const tasks = Array.from({ length: 30 }, (_, index) => `- [ ] Tâche ${index}`).join("\n");
  const { file, service } = await fixture(`# Todo\n\n${tasks}\n`);
  await assert.rejects(service.saveRaw("# Todo\n\n- [ ] Seule\n"), /refused/);
  assert.equal((await fs.readFile(file, "utf8")).match(/- \[ \]/g).length, 30);
  await assert.rejects(service.saveRaw(""), /refused/);
});

test("deleted project: its folders go, their tasks and notes move out of any folder", async () => {
  const { file, service } = await fixture("- [ ] Loose task\n");
  const { folders } = await service.syncProjectFolders([{ id: "project-atlas", name: "Atlas" }, { id: "project-orbit", name: "Orbit" }]);
  const atlas = folders.find((folder) => folder.projectId === "project-atlas");
  const design = (await service.addFolder({ name: "Design", parentId: atlas.id })).folders.find((folder) => folder.name === "Design");
  await service.add({ text: "Draw the logo", folderId: design.id });
  await service.add({ text: "Ship Atlas", projectId: "project-atlas" });
  await service.add({ text: "Ship Orbit", projectId: "project-orbit" });
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(/^(.*Ship Atlas.*)$/m, "$1\n  a hand-written note"));

  assert.deepEqual(await service.removeProjectFolders((id) => id === "project-atlas"), { removed: 2, moved: 2 });
  const view = await service.list();
  assert.deepEqual(view.folders.map((folder) => folder.name), ["Orbit", "Sans dossier"]);
  assert.deepEqual(view.todos.map((todo) => [todo.text, todo.folderId === "root", todo.projectId]), [
    ["Loose task", true, null], ["Ship Atlas", true, null], ["Draw the logo", true, null], ["Ship Orbit", false, "project-orbit"],
  ]);
  assert.match(await fs.readFile(file, "utf8"), /Ship Atlas.*\n {2}a hand-written note\n/);
});
