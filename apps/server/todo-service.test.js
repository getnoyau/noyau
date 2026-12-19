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

test("a due time is stored next to the due date and goes away with it", async () => {
  const { file, service } = await fixture("- [ ] Call the supplier 📅 2026-08-27\n");
  const [task] = (await service.list()).todos;
  assert.equal(task.dueTime, null);
  assert.equal((await service.update(task.id, { dueTime: "14:15" })).todo.dueTime, "14:15");
  assert.equal(parseDocument(await fs.readFile(file, "utf8")).tasks[0].dueTime, "14:15");
  // A new day keeps the time; no date, no time.
  assert.equal((await service.update(task.id, { dueDate: "2026-08-28" })).todo.dueTime, "14:15");
  assert.equal((await service.update(task.id, { dueDate: null })).todo.dueTime, null);
  await assert.rejects(service.update(task.id, { dueTime: "25:00" }), /Invalid due time/);
  const { todo } = await service.add({ text: "Review payroll", dueDate: "2026-08-28", dueTime: "09:30" });
  assert.equal(todo.dueTime, "09:30");
});

test("a start date is optional, kept in the file and never after the due date", async () => {
  const { file, service } = await fixture("- [ ] Livrer version 📅 2026-08-27\n- [ ] Sans date\n");
  const { todos } = await service.list();
  assert.equal("startDate" in todos[0], false);
  assert.doesNotMatch(await fs.readFile(file, "utf8"), /startDate/);

  const { todo } = await service.update(todos[0].id, { startDate: "2026-08-20" });
  assert.equal(todo.startDate, "2026-08-20");
  assert.equal(parseDocument(await fs.readFile(file, "utf8")).tasks[0].startDate, "2026-08-20");
  await assert.rejects(service.update(todos[0].id, { startDate: "2026-09-01" }), /start date is after/);
  await assert.rejects(service.update(todos[0].id, { startDate: "2026-02-31" }), /Invalid start date/);

  // The calendar moves only the due date: the start follows instead of refusing the change.
  const moved = await service.update(todos[0].id, { dueDate: "2026-08-18" });
  assert.equal(moved.todo.startDate, "2026-08-18");
  const cleared = await service.update(todos[0].id, { startDate: null });
  assert.equal("startDate" in cleared.todo, false);

  const added = await service.add({ text: "Nouvelle", startDate: "2026-08-01", dueDate: "2026-08-07" });
  assert.equal(added.todo.startDate, "2026-08-01");
});

test("todo reminders fire day before, due day, then once daily", async () => {
  const { service } = await fixture("- [ ] Livrer version 📅 2026-08-27\n");
  const [before] = await service.reminders(new Date(2026, 7, 26, 10));
  assert.equal(before.kind, "tomorrow");
  await service.markReminded(before.id, before.reminderKey);
  assert.equal((await service.reminders(new Date(2026, 7, 26, 18))).length, 0);
  const [due] = await service.reminders(new Date(2026, 7, 27, 10));
  assert.equal(due.kind, "today");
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

test("free folder: creation, tasks inside, deletion without loss", async () => {
  const { service } = await fixture("");
  const { folders } = await service.addFolder({ name: "Maison" });
  const maison = folders.find((folder) => folder.name === "Maison");
  const created = await service.add({ text: "Changer ampoule", folderId: maison.id });
  assert.equal(created.todo.folderId, maison.id);

  const removed = await service.removeFolder(maison.id);
  assert.equal(removed.folders.some((folder) => folder.name === "Maison"), false);
  assert.equal(removed.todos.length, 1);
  assert.equal(removed.todos[0].folderId, "root");
});

test("struck-through task: it moves to the bottom of the folder and keeps its end date", async () => {
  const { service } = await fixture("- [ ] Une\n- [ ] Deux\n- [ ] Trois\n");
  const { todos } = await service.list();
  const done = await service.update(todos[0].id, { completed: true });
  assert.deepEqual(done.todos.map((todo) => todo.text), ["Deux", "Trois", "Une"]);
  assert.equal(done.todo.completed, true);
  assert.match(done.todo.completedAt, /^\d{4}-\d{2}-\d{2}T/);

  const undone = await service.update(todos[0].id, { completed: false });
  assert.equal(undone.todo.completedAt, null);
});

test("up/down moves and direct send to the bottom stay within the folder", async () => {
  const { service } = await fixture("- [ ] Une\n- [ ] Deux\n\n## Maison\n\n- [ ] Balai\n");
  const { todos } = await service.list();
  const top = await service.move(todos[1].id, "top");
  assert.deepEqual(top.todos.map((todo) => todo.text), ["Deux", "Une", "Balai"]);

  const bottom = await service.move(top.todos[0].id, "bottom");
  assert.deepEqual(bottom.todos.map((todo) => todo.text), ["Une", "Deux", "Balai"]);

  // The broom is alone in Maison: it must not move out of its folder.
  const stuck = await service.move(bottom.todos[2].id, "up");
  assert.deepEqual(stuck.todos.map((todo) => todo.text), ["Une", "Deux", "Balai"]);
});

test("drag and drop: the task lands before another one in the same folder", async () => {
  const { service } = await fixture("- [ ] Une\n- [ ] Deux\n- [ ] Trois\n");
  const { todos } = await service.list();
  const moved = await service.placeBefore(todos[2].id, todos[0].id);
  assert.deepEqual(moved.todos.map((todo) => todo.text), ["Trois", "Une", "Deux"]);

  const last = await service.placeBefore(moved.todos[0].id, null);
  assert.deepEqual(last.todos.map((todo) => todo.text), ["Une", "Deux", "Trois"]);
});

test("three task states: todo, review (to test), done", async () => {
  const { file, service } = await fixture("- [ ] À faire\n- [/] À vérifier\n- [x] Terminé\n");
  const { todos } = await service.list();
  assert.equal(todos.length, 3);
  assert.equal(todos[0].status, "todo");
  assert.equal(todos[0].completed, false);
  assert.equal(todos[1].status, "review");
  assert.equal(todos[1].completed, false);
  assert.equal(todos[2].status, "done");
  assert.equal(todos[2].completed, true);

  // Move to review
  const reviewed = await service.update(todos[0].id, { status: "review" });
  assert.equal(reviewed.todo.status, "review");
  assert.equal(reviewed.todo.completed, false);

  const content = await fs.readFile(file, "utf8");
  assert.match(content, /- \[\/\] À faire/);

  // Move to done
  const finished = await service.update(todos[0].id, { status: "done" });
  assert.equal(finished.todo.status, "done");
  assert.equal(finished.todo.completed, true);

  // Back to todo
  const reopened = await service.update(todos[0].id, { status: "todo" });
  assert.equal(reopened.todo.status, "todo");
  assert.equal(reopened.todo.completed, false);
});

test("task comments: add, delete and persistence over time", async () => {
  const { file, service } = await fixture("- [ ] Tâche avec discussion\n");
  const { todos } = await service.list();
  const todoId = todos[0].id;

  const added1 = await service.addComment(todoId, { text: "Premier retour de test", author: "Alex" });
  assert.equal(added1.todo.comments.length, 1);
  assert.equal(added1.todo.comments[0].text, "Premier retour de test");
  assert.equal(added1.todo.comments[0].author, "Alex");

  const added2 = await service.addComment(todoId, { text: "Deuxième note de suivi", author: "Antigravity" });
  assert.equal(added2.todo.comments.length, 2);
  assert.equal(added2.todo.comments[1].text, "Deuxième note de suivi");

  const content = await fs.readFile(file, "utf8");
  assert.match(content, /Premier retour de test/);
  assert.match(content, /Deuxième note de suivi/);

  // Reread the file from a new instance
  const fresh = new TodoService({ file });
  const reloaded = await fresh.list();
  assert.equal(reloaded.todos[0].comments.length, 2);

  // Deleting a comment
  const removed = await service.removeComment(todoId, added1.comment.id);
  assert.equal(removed.todo.comments.length, 1);
  assert.equal(removed.todo.comments[0].text, "Deuxième note de suivi");
});

test("custom zones survive the Markdown file without forcing the review status", async () => {
  const { file, service } = await fixture("- [ ] Tâche déplacée dans une zone maison\n");
  const { todos } = await service.list();
  const todoId = todos[0].id;

  const moved = await service.update(todoId, { status: "col-abcdef12" });
  assert.equal(moved.todo.status, "col-abcdef12");
  assert.equal(moved.todo.completed, false);

  // The Markdown checkbox stays without review status (/): neutral checkbox [ ]
  const content = await fs.readFile(file, "utf8");
  assert.match(content, /^- \[ \] Tâche déplacée/m);

  const fresh = new TodoService({ file });
  const reloaded = await fresh.list();
  assert.equal(reloaded.todos[0].status, "col-abcdef12");

  // An invalid status falls back to « a faire » rather than breaking the task.
  const rejected = await service.update(todoId, { status: "ZONE INVALIDE" });
  assert.equal(rejected.todo.status, "col-abcdef12");
});

test("task priority: detection, update and persistence", async () => {
  const { file, service } = await fixture("- [ ] Tâche urgente 🔴\n- [ ] Tâche normale\n");
  const { todos } = await service.list();
  assert.equal(todos[0].priority, "high");
  assert.equal(todos[1].priority, "medium");

  const updated = await service.update(todos[1].id, { priority: "low" });
  assert.equal(updated.todo.priority, "low");

  const fresh = new TodoService({ file });
  const reloaded = await fresh.list();
  assert.equal(reloaded.todos[1].priority, "low");

  const added = await service.add({ text: "Nouvelle tâche sans priorité explicite" });
  assert.equal(added.todo.priority, "medium");
});

test("raw markdown view: direct read and write", async () => {
  const initial = "# Mon Vault\n\n- [ ] Tâche 1\n- [ ] Tâche 2\n";
  const { service } = await fixture(initial);
  const raw = await service.readRaw();
  assert.equal(raw, initial);

  const updatedRaw = "# Mon Vault\n\n- [ ] Tâche 1\n- [x] Tâche 2 finie\n- [ ] Tâche 3 nouvelle\n";
  const doc = await service.saveRaw(updatedRaw);
  assert.equal(doc.todos.length, 3);
  assert.equal(doc.todos[1].completed, true);
  assert.equal(await service.readRaw(), updatedRaw);
});

test("subfolders per project: creation with parentId, tasks, rename and deletion", async () => {
  const { service } = await fixture("");
  const synced = await service.syncProjectFolders([{ id: "project-orbit", name: "Orbit" }]);
  const orbit = synced.folders.find((f) => f.projectId === "project-orbit");
  assert.ok(orbit);

  const res1 = await service.addFolder({ name: "Développement", parentId: orbit.id, projectId: "project-orbit" });
  const dev = res1.folders.find((f) => f.name === "Développement" && f.parentId === orbit.id);
  assert.ok(dev);
  assert.equal(dev.projectId, "project-orbit");

  const res2 = await service.addFolder({ name: "Design", parentId: orbit.id, projectId: "project-orbit" });
  const design = res2.folders.find((f) => f.name === "Design" && f.parentId === orbit.id);
  assert.ok(design);

  // Task in the Development subfolder
  const created = await service.add({ text: "Créer API", folderId: dev.id });
  assert.equal(created.todo.folderId, dev.id);

  // Subfolder rename
  const renamed = await service.renameFolder(dev.id, "Code & Dev");
  const devRenamed = renamed.folders.find((f) => f.id === dev.id);
  assert.equal(devRenamed.name, "Code & Dev");

  // Deleting the subfolder moves the task to the parent folder
  const removed = await service.removeFolder(dev.id);
  assert.equal(removed.folders.some((f) => f.id === dev.id), false);
  const movedTodo = removed.todos.find((t) => t.id === created.todo.id);
  assert.equal(movedTodo.folderId, orbit.id);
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

test("ticket keys are assigned in one write, unique, without touching activity", async () => {
  const { file, service } = await fixture("");
  try {
    const a = (await service.add({ text: "Un", projectId: "p1" })).todo;
    const b = (await service.add({ text: "Deux", projectId: "p1" })).todo;
    await service.update(a.id, { key: "ABC-4" });
    const before = (await service.list()).todos.find((todo) => todo.id === b.id).activityAt;
    const writes = [];
    const original = service.writeDocument.bind(service);
    service.writeDocument = (document) => { writes.push(1); return original(document); };
    const [first, second] = await Promise.all([service.assignTicketKeys({ p1: "ABC", p2: "ZZ" }), service.assignTicketKeys({ p1: "ABC" })]);
    assert.deepEqual([first, second, writes.length], [1, 0, 1]);
    const after = (await service.list()).todos.find((todo) => todo.id === b.id);
    assert.equal(after.key, "ABC-5");
    assert.equal(after.activityAt, before);
  } finally {
    await fs.rm(path.dirname(file), { recursive: true, force: true });
  }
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

test("orphan folders: only empty ones go; free folders, live projects and folders in use stay untouched", async () => {
  const { file, service } = await fixture("");
  const { folders } = await service.syncProjectFolders([
    { id: "project-live", name: "Live" }, { id: "project-empty", name: "Empty" }, { id: "project-empty-2", name: "Empty" },
    { id: "project-used", name: "Used" }, { id: "project-noted", name: "Noted" },
  ]);
  const folderOf = (projectId) => folders.find((folder) => folder.projectId === projectId);
  await service.addFolder({ name: "Home" });
  await service.addFolder({ name: "Old sub", parentId: folderOf("project-empty").id });
  const sub = (await service.addFolder({ name: "Used sub", parentId: folderOf("project-used").id })).folders.find((folder) => folder.name === "Used sub");
  await service.add({ text: "Still here", folderId: sub.id });
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(/^(## Noted.*)$/m, "$1\nA hand-written note"));

  const isGone = (id) => id !== "project-live";
  assert.deepEqual(await service.removeProjectFolders(isGone, { emptyOnly: true }), { removed: 3, moved: 0 });
  const view = await service.list();
  assert.deepEqual(view.folders.map((folder) => folder.name), ["Live", "Used", "Used sub", "Noted", "Home", "Sans dossier"]);
  assert.equal(view.todos[0].folderId, sub.id);

  const before = await fs.readFile(file, "utf8");
  assert.deepEqual(await service.removeProjectFolders(isGone, { emptyOnly: true }), { removed: 0, moved: 0 });
  assert.equal(await fs.readFile(file, "utf8"), before);
});
