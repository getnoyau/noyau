// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { NetworkError, createSyncEngine, memoryStorage, threeWay } from "./sync-engine.js";
import { applyTodoOps, calendarView, conflictChoices, localNoteList, noteOperation, notesAdapter, pluginsAdapter, storeNoteBundle, todoOperation, todosAdapter } from "./adapters.js";
import { createOfflineClient } from "./offline-client.js";

// Faux serveur Noyau minimal : tâches et notes, avec contrôle de version des notes comme le vrai.
function fakeServer() {
  const state = { online: true, todos: [{ id: "t1", text: "Acheter du pain", status: "todo", completed: false, priority: "medium", folderId: "root", dueDate: "" }], notes: { n1: { id: "n1", title: "Plan", body: "v1", tags: [], folder: "", notebookId: null, pinned: false, updatedAt: 100, trashedAt: null } }, seq: 1, calls: [], plugin: {} };
  const reply = (status, body) => ({ ok: status < 400, status, body });
  async function request(path, { method = "GET", body } = {}) {
    if (!state.online) throw new NetworkError();
    const data = body ? JSON.parse(body) : {};
    state.calls.push(`${method} ${path}`);
    if (path === "/api/todos" && method === "GET") return reply(200, { todos: structuredClone(state.todos) });
    if (path === "/api/todos" && method === "POST") { const todo = { id: `t${++state.seq}`, status: "todo", completed: false, priority: "medium", folderId: "root", dueDate: "", ...data }; state.todos.unshift(todo); return reply(200, { todo, todos: state.todos }); }
    let match = /^\/api\/todos\/([^/]+)$/.exec(path);
    if (match) {
      const todo = state.todos.find((item) => item.id === match[1]);
      if (!todo) return reply(404, { error: "Tâche introuvable" });
      if (method === "PATCH") { Object.assign(todo, data); if (data.status) todo.completed = data.status === "done"; return reply(200, { todo, todos: state.todos }); }
      if (method === "DELETE") { state.todos = state.todos.filter((item) => item !== todo); return reply(200, { todos: state.todos }); }
    }
    if (path === "/api/notes" && method === "POST") { const id = `n${++state.seq}`; state.notes[id] = { id, title: "", body: "", tags: [], folder: "", notebookId: null, pinned: false, trashedAt: null, ...data, updatedAt: 1000 + state.seq }; return reply(200, { note: state.notes[id] }); }
    match = /^\/api\/notes\/([^/]+)$/.exec(path);
    if (match) {
      const note = state.notes[match[1]];
      if (!note) return reply(404, { error: "Note introuvable" });
      if (method === "GET") return reply(200, { note });
      if (method === "DELETE") { note.trashedAt = 5; return reply(200, { trashed: true }); }
      if (method === "PATCH") {
        if (data.baseUpdatedAt !== undefined && data.baseUpdatedAt !== note.updatedAt) return reply(409, { error: "Modifiée ailleurs", current: structuredClone(note) });
        const { baseUpdatedAt, ...changes } = data;
        Object.assign(note, changes, { updatedAt: note.updatedAt + 1 });
        return reply(200, { note });
      }
    }
    match = /^\/api\/plugins\/([^/]+)\/offline\/([^/]+)$/.exec(path);
    if (match && method === "POST") {
      const results = data.ops.map((op) => {
        const current = state.plugin[op.recordId];
        if (current && op.baseRev !== current.rev && !op.force) return { id: op.id, status: "conflict", record: current };
        state.plugin[op.recordId] = { id: op.recordId, ...op.data, rev: (current?.rev || 0) + 1 };
        return { id: op.id, status: "ok", record: state.plugin[op.recordId] };
      });
      return reply(200, { results });
    }
    return reply(404, { error: "route" });
  }
  return { state, request };
}

const engineFor = (server, storage = memoryStorage()) => createSyncEngine({ storage, request: server.request, adapters: { todos: todosAdapter, notes: notesAdapter(), plugins: pluginsAdapter } });

test("fusion à trois voies : champ intact passe, champ modifié des deux côtés devient conflit", () => {
  const { apply, clash } = threeWay({ text: "a", status: "todo" }, { text: "b", status: "todo" }, { text: "c", status: "done" });
  assert.deepEqual(apply, { status: "done" });
  assert.deepEqual(clash.text, { mine: "c", server: "b", base: "a" });
});

test("tâches : création et cochage hors ligne, puis synchronisation qui remplace l'identifiant local", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  engine.setSnapshot("todos", { todos: structuredClone(server.state.todos) });
  server.state.online = false;
  const create = todoOperation("/api/todos", "POST", JSON.stringify({ text: "Appeler Paul" }), { view: engine.snapshot("todos") });
  engine.enqueue(create);
  const tick = todoOperation(`/api/todos/${create.target}`, "PATCH", JSON.stringify({ status: "done" }), { view: applyTodoOps(engine.snapshot("todos"), engine.pending()), serverView: engine.snapshot("todos") });
  engine.enqueue(tick);
  assert.equal(engine.pending().length, 1, "le cochage est fusionné dans la création");
  const local = applyTodoOps(engine.snapshot("todos"), engine.pending());
  assert.equal(local.todos[0].text, "Appeler Paul");
  assert.equal(local.todos[0].completed, true);
  assert.equal((await engine.sync()).remaining, 1, "réseau coupé : rien ne part, rien ne se perd");
  assert.equal(engine.status().state, "offline");
  server.state.online = true;
  const result = await engine.sync();
  assert.equal(result.remaining, 0);
  const created = server.state.todos.find((todo) => todo.text === "Appeler Paul");
  assert.equal(created.status, "done");
  assert.equal(engine.realId(create.target), created.id);
  assert.equal(engine.status().state, "synced");
});

test("tâches : modification concurrente du même champ gardée en conflit, l'autre champ passe", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  engine.setSnapshot("todos", { todos: structuredClone(server.state.todos) });
  engine.enqueue(todoOperation("/api/todos/t1", "PATCH", JSON.stringify({ text: "Pain complet", dueDate: "2026-12-01" }), { view: engine.snapshot("todos"), serverView: engine.snapshot("todos") }));
  server.state.todos[0].text = "Pain de seigle";
  await engine.sync();
  assert.equal(server.state.todos[0].text, "Pain de seigle", "le serveur n'est pas écrasé");
  assert.equal(server.state.todos[0].dueDate, "2026-12-01", "le déplacement au calendrier passe");
  const [conflict] = engine.conflicts();
  assert.equal(conflict.kind, "edit");
  assert.equal(conflict.fields.text.mine, "Pain complet");
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.state.todos[0].text, "Pain complet");
  assert.equal(engine.status().state, "synced");
});

test("tâches : « garder les deux » laisse la tâche du serveur et ajoute ma version à côté", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  engine.setSnapshot("todos", { todos: structuredClone(server.state.todos) });
  engine.enqueue(todoOperation("/api/todos/t1", "PATCH", JSON.stringify({ text: "Pain complet" }), { view: engine.snapshot("todos"), serverView: engine.snapshot("todos") }));
  server.state.todos[0].text = "Pain de seigle";
  await engine.sync();
  const [conflict] = engine.conflicts();
  assert.deepEqual(conflictChoices(conflict), ["mine", "theirs", "both"]);
  await engine.resolve(conflict.id, "both");
  assert.deepEqual(server.state.todos.map((todo) => todo.text).sort(), ["Pain complet", "Pain de seigle"]);
  assert.equal(server.state.todos.find((todo) => todo.text === "Pain complet").folderId, "root", "la copie reste dans le même dossier");
  assert.equal(engine.status().state, "synced");
});

test("tâches : tâche supprimée ailleurs → conflit, « garder la mienne » la recrée", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  engine.setSnapshot("todos", { todos: structuredClone(server.state.todos) });
  engine.enqueue(todoOperation("/api/todos/t1", "PATCH", JSON.stringify({ status: "done" }), { view: engine.snapshot("todos"), serverView: engine.snapshot("todos") }));
  server.state.todos = [];
  await engine.sync();
  const [conflict] = engine.conflicts();
  assert.equal(conflict.kind, "deleted-remote");
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.state.todos[0].text, "Acheter du pain");
  assert.equal(server.state.todos[0].status, "done");
});

test("calendrier : les tâches datées hors ligne apparaissent comme évènements", () => {
  const view = calendarView({ events: [{ uid: "e1", title: "Externe" }] }, { todos: [{ id: "t1", text: "Rendu", dueDate: "2026-12-03", status: "todo" }, { id: "t2", text: "Sans date" }] });
  assert.equal(view.events.length, 1);
  assert.deepEqual(view.todos.map((item) => [item.uid, item.start]), [["t1", "2026-12-03"]]);
});

test("notes : édition hors ligne sans conflit, puis rejouée avec la bonne version", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  storeNoteBundle(engine, { notes: [structuredClone(server.state.notes.n1)], ids: ["n1"], notebooks: [] });
  engine.enqueue(noteOperation("/api/notes/n1", "PATCH", JSON.stringify({ body: "v2" }), engine));
  engine.enqueue(noteOperation("/api/notes/n1", "PATCH", JSON.stringify({ body: "v2 complétée", tags: "idée, #plan" }), engine));
  assert.equal(engine.pending().length, 1, "la frappe continue ne crée qu'une opération");
  const list = localNoteList(engine, "q=complétée");
  assert.equal(list.notes.length, 1);
  assert.deepEqual(list.notes[0].tags, ["idée", "plan"]);
  await engine.sync();
  assert.equal(server.state.notes.n1.body, "v2 complétée");
  assert.equal(engine.conflicts().length, 0);
});

test("notes : conflit réel → les deux versions sont gardées (copie à côté) et signalées", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  storeNoteBundle(engine, { notes: [structuredClone(server.state.notes.n1)], ids: ["n1"] });
  engine.enqueue(noteOperation("/api/notes/n1", "PATCH", JSON.stringify({ body: "écrit dans le train" }), engine));
  Object.assign(server.state.notes.n1, { body: "écrit au bureau", updatedAt: 200 });
  await engine.sync();
  assert.equal(server.state.notes.n1.body, "écrit au bureau");
  const copy = Object.values(server.state.notes).find((note) => note.body === "écrit dans le train");
  assert.ok(copy, "la version hors ligne existe en copie");
  assert.match(copy.title, /version hors ligne/);
  const [conflict] = engine.conflicts();
  assert.equal(conflict.kind, "note-copy");
  assert.equal(conflict.copyId, copy.id);
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.state.notes.n1.body, "écrit dans le train");
  assert.ok(copy.trashedAt, "la copie part à la corbeille, pas purgée");
});

test("notes : champs différents modifiés de part et d'autre → fusion sans copie", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  storeNoteBundle(engine, { notes: [structuredClone(server.state.notes.n1)], ids: ["n1"] });
  engine.enqueue(noteOperation("/api/notes/n1", "PATCH", JSON.stringify({ title: "Plan 2027" }), engine));
  Object.assign(server.state.notes.n1, { body: "v1 bureau", updatedAt: 150 });
  await engine.sync();
  assert.equal(server.state.notes.n1.title, "Plan 2027");
  assert.equal(server.state.notes.n1.body, "v1 bureau");
  assert.equal(Object.keys(server.state.notes).length, 1);
});

test("notes : création hors ligne puis modification de la note locale", async () => {
  const server = fakeServer();
  const engine = engineFor(server);
  await engine.ready("p");
  storeNoteBundle(engine, { notes: [], ids: [] });
  const create = noteOperation("/api/notes", "POST", JSON.stringify({ title: "", body: "" }), engine);
  engine.enqueue(create);
  engine.enqueue(noteOperation(`/api/notes/${create.target}`, "PATCH", JSON.stringify({ body: "# Courses\nlait" }), engine));
  assert.equal(localNoteList(engine).notes[0].title, "Courses");
  await engine.sync();
  const created = server.state.notes[engine.realId(create.target)];
  assert.equal(created.body, "# Courses\nlait");
});

test("plugins : enregistrement en conflit gardé puis forcé", async () => {
  const server = fakeServer();
  server.state.plugin.r1 = { id: "r1", label: "serveur", rev: 3 };
  const engine = engineFor(server);
  await engine.ready("p");
  engine.enqueue({ collection: "plugins", type: "record", change: "put", pluginId: "demo", name: "items", target: "r1", data: { label: "local" }, base: 2 });
  await engine.sync();
  const [conflict] = engine.conflicts();
  assert.equal(conflict.kind, "plugin-record");
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.state.plugin.r1.label, "local");
});

test("file persistée : un rechargement de l'appli reprend les opérations en attente", async () => {
  const server = fakeServer();
  const storage = memoryStorage();
  server.state.online = false;
  const first = engineFor(server, storage);
  await first.ready("p");
  first.setSnapshot("todos", { todos: structuredClone(server.state.todos) });
  first.enqueue(todoOperation("/api/todos", "POST", JSON.stringify({ text: "Survit au rechargement" }), {}));
  await first.flush();
  const second = engineFor(server, storage);
  await second.ready("p");
  assert.equal(second.pending().length, 1);
  server.state.online = true;
  await second.sync();
  assert.ok(server.state.todos.some((todo) => todo.text === "Survit au rechargement"));
});

test("client : lecture et écriture hors ligne passent par la copie locale", async () => {
  const server = fakeServer();
  let forced = false;
  const transport = (path, options) => server.request(path, options);
  const client = createOfflineClient({ transport, scope: () => "p", storage: memoryStorage(), forcedOffline: () => forced });
  const online = async (path = "/api/todos", options = {}) => { const response = await server.request(path, options); if (!response.ok) throw Object.assign(new Error(response.body.error), { status: response.status }); return response.body; };
  const first = await client.call("/api/todos", {}, () => online("/api/todos"));
  assert.equal(first.todos.length, 1);
  forced = true;
  server.state.online = false;
  const queued = await client.call("/api/todos", { method: "POST", body: JSON.stringify({ text: "Hors ligne" }) }, () => online());
  assert.equal(queued.offlineQueued, true);
  assert.equal(queued.todos[0].text, "Hors ligne");
  const read = await client.call("/api/todos", {}, () => online());
  assert.equal(read.todos.length, 2);
  assert.equal(client.status().state, "offline");
  await assert.rejects(client.call("/api/notes/notebooks", { method: "POST", body: "{}" }, () => online()), /reconnecté/);
  forced = false;
  server.state.online = true;
  await client.sync();
  assert.equal(server.state.todos.length, 2);
  assert.equal(client.status().state, "synced");
});
