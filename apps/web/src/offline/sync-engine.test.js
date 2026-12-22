// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { NetworkError, createSyncEngine, memoryStorage, threeWay } from "./sync-engine.js";
import { applyTodoOps, conflictChoices, localNoteList, noteOperation, notesAdapter, pluginsAdapter, storeNoteBundle, todoOperation, todosAdapter } from "./adapters.js";
import { createOfflineClient } from "./offline-client.js";
import { tr } from "../i18n.js";

// Minimal fake Noyau server: todos and notes, with note version checks like the real one.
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
    if (/^\/api\/todos\/[^/]+\/move$/.test(path)) return reply(200, { todos: state.todos });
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

test("three-way merge: untouched field passes, field changed on both sides becomes a conflict", () => {
  const { apply, clash } = threeWay({ text: "a", status: "todo" }, { text: "b", status: "todo" }, { text: "c", status: "done" });
  assert.deepEqual(apply, { status: "done" });
  assert.deepEqual(clash.text, { mine: "c", server: "b", base: "a" });
});

test("todos: offline create and check, then sync replaces the local id", async () => {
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

test("todos: concurrent change to the same field kept as a conflict, the other field passes", async () => {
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

test("todos: 'keep both' leaves the server todo and adds my version next to it", async () => {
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

test("todos: todo deleted elsewhere → conflict, 'keep mine' recreates it", async () => {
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

test("notes: offline edit without conflict, then replayed with the right version", async () => {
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

test("notes: real conflict → both versions kept (copy alongside) and flagged", async () => {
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
  assert.match(copy.title, /offline version/);
  const [conflict] = engine.conflicts();
  assert.equal(conflict.kind, "note-copy");
  assert.equal(conflict.copyId, copy.id);
  await engine.resolve(conflict.id, "mine");
  assert.equal(server.state.notes.n1.body, "écrit dans le train");
  assert.ok(copy.trashedAt, "la copie part à la corbeille, pas purgée");
});

test("notes: different fields changed on each side → merge without copy", async () => {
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

test("notes: offline create then edit of the local note", async () => {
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

test("plugins: save kept as a conflict then forced", async () => {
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

test("plugins: an unconfirmed action is still set aside after a reload, and is not sent again", async () => {
  const storage = memoryStorage();
  let sent = 0;
  const request = async () => { sent += 1; throw Object.assign(new NetworkError(), { isAnswerReplaced: true }); };
  const open = async () => { const engine = createSyncEngine({ storage, request, adapters: { plugins: pluginsAdapter } }); await engine.ready("p"); return engine; };
  const first = await open();
  first.enqueue({ collection: "plugins", type: "action", pluginId: "wishes", action: "greet", payload: null, title: "greet" });
  await first.sync();
  await first.flush();
  const second = await open();
  await second.sync();
  assert.deepEqual(second.conflicts().map((conflict) => conflict.kind), ["unconfirmed"]);
  assert.equal(second.pending().length, 0);
  assert.equal(sent, 1);
});

test("notes: a creation the page answered twice, across a reload, is set aside; retry creates it under its real id", async () => {
  const storage = memoryStorage();
  const server = fakeServer();
  let isAnswerReplaced = true;
  const request = async (path, options = {}) => {
    if (path === "/api/notes" && options.method === "GET") return { ok: true, status: 200, body: { notes: [] } };
    const response = await server.request(path, options);
    if (isAnswerReplaced) throw Object.assign(new NetworkError(), { isAnswerReplaced: true });
    return response;
  };
  const open = async () => { const engine = createSyncEngine({ storage, request, adapters: { notes: notesAdapter() } }); await engine.ready("p"); return engine; };
  const first = await open();
  const { target } = first.enqueue(noteOperation("/api/notes", "POST", JSON.stringify({ title: "List", body: "Milk" }), first));
  await first.sync();
  assert.equal(first.pending().length, 1);
  await first.flush();
  const second = await open();
  await second.sync();
  await second.sync();
  assert.deepEqual([second.pending().length, second.conflicts().map((conflict) => conflict.kind)], [0, ["unconfirmed"]]);
  assert.equal(server.state.calls.length, 2);
  isAnswerReplaced = false;
  await second.resolve(second.conflicts()[0].id, "mine");
  assert.equal(server.state.notes[second.realId(target)].title, "List");
});

test("persisted queue: an app reload resumes pending operations", async () => {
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

test("client: offline reads and writes go through the local copy", async () => {
  const server = fakeServer();
  let forced = false;
  const transport = (path, options) => server.request(path, options);
  const client = createOfflineClient({ transport, scope: () => "p", tr, storage: memoryStorage(), forcedOffline: () => forced });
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

// Client on a fake server whose task writes can fail with a 503 or wait for a signal.
async function todosClient() {
  const server = fakeServer();
  server.state.todos = ["a", "b", "c"].map((id) => ({ id, text: id, status: "todo", completed: false, priority: "medium", folderId: "root" }));
  const gate = { down: false, hold: null };
  const transport = async (path, options = {}) => {
    if (gate.down) return { ok: false, status: 503, body: { error: "Unavailable" } };
    const response = structuredClone(await server.request(path, options));
    if (gate.hold) await gate.hold;
    return response;
  };
  const client = createOfflineClient({ transport, scope: () => "p", tr, storage: memoryStorage() });
  const call = (path, options = {}) => client.call(path, options, async () => {
    const response = await transport(path, options);
    if (!response.ok) throw Object.assign(new Error(response.body.error), { status: response.status });
    return response.body;
  });
  const read = () => call("/api/todos");
  const move = (id, status) => call(`/api/todos/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
  // A read that works again replaces the 15 s retry, which would keep the test process alive.
  const recover = () => { gate.down = false; return read(); };
  await read();
  return { server, gate, client, call, read, move, recover };
}
const statuses = (view) => Object.fromEntries(view.todos.map((todo) => [todo.id, todo.status]));

test("client: a queued move keeps the moves the server already saved", async () => {
  const { server, gate, client, read, move, recover } = await todosClient();
  await move("a", "review");
  gate.down = true;
  const queued = await move("b", "done");
  assert.equal(queued.offlineQueued, true);
  assert.deepEqual(statuses(queued), { a: "review", b: "done", c: "todo" });
  assert.equal(queued.todo.activityAt, client.engine.pending("todos")[0].at, "a queued move is dated, so the card keeps its place in the column");
  assert.deepEqual(statuses(await read()), { a: "review", b: "done", c: "todo" }, "a failed refresh shows the same list");
  await recover();
  await client.sync();
  assert.deepEqual(statuses(server.state), { a: "review", b: "done", c: "todo" });
  gate.down = true;
  assert.deepEqual(statuses(await read()), { a: "review", b: "done", c: "todo" }, "what the queue sent is kept too");
});

test("client: a queued move sent back over a saved one is not a conflict", async () => {
  const { server, gate, client, move, recover } = await todosClient();
  await move("a", "review");
  gate.down = true;
  await move("a", "done");
  await recover();
  await client.sync();
  assert.equal(client.engine.conflicts().length, 0);
  assert.equal(server.state.todos[0].status, "done");
});

test("client: a slow answer does not undo a newer move", async () => {
  const { gate, move, recover } = await todosClient();
  const hold = (target) => { let release; target.hold = new Promise((resolve) => { release = resolve; }); return release; };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  let release = hold(gate);
  const slowWrite = move("a", "review");
  await settle();
  gate.hold = null;
  gate.down = true;
  await move("b", "done");
  release();
  assert.deepEqual(statuses(await slowWrite), { a: "review", b: "done", c: "todo" }, "a write answered late keeps the queued move");
  await recover();

  const other = await todosClient();
  release = hold(other.gate);
  const slowRead = other.read();
  await settle();
  other.gate.hold = null;
  await other.move("c", "review");
  release();
  assert.deepEqual(statuses(await slowRead), { a: "todo", b: "todo", c: "review" }, "a read that left before the move is out of date");
});

const conflictFields = (client) => client.engine.conflicts().map((item) => item.fields);

test("client: moving a task again while offline is never a conflict with my own move", async () => {
  const { server, gate, client, move, recover } = await todosClient();
  gate.down = true;
  await move("a", "review");
  await move("b", "review");
  const queued = await move("a", "done");
  assert.ok(queued.todo.activityAt >= queued.todos.find((todo) => todo.id === "b").activityAt, "the last card moved stays above");
  await recover();
  await client.sync();
  assert.deepEqual(client.engine.conflicts(), []);
  assert.deepEqual(statuses(server.state), { a: "done", b: "review", c: "todo" });
});

test("client: a change made elsewhere in between is still reported, once", async () => {
  const { server, gate, client, move, recover } = await todosClient();
  gate.down = true;
  await move("a", "review");
  await move("b", "review");
  await move("a", "done");
  server.state.todos[0].status = "doing";
  await recover();
  await client.sync();
  assert.deepEqual(conflictFields(client), [{ status: { mine: "done", server: "doing", base: "todo" } }]);
  assert.deepEqual(statuses(server.state), { a: "doing", b: "review", c: "todo" }, "the other change is not overwritten");
});

test("client: an edit or a delete queued after a move of the same task follows it", async () => {
  const { server, gate, client, call, move, recover } = await todosClient();
  gate.down = true;
  for (const id of ["a", "b"]) await move(id, "review");
  await call("/api/todos/a/move", { method: "POST", body: JSON.stringify({ beforeId: null }) });
  await call("/api/todos/a", { method: "PATCH", body: JSON.stringify({ text: "a edited", status: "done" }) });
  await call("/api/todos/b", { method: "DELETE" });
  await recover();
  await client.sync();
  assert.deepEqual(client.engine.conflicts(), []);
  assert.deepEqual(server.state.todos.map(({ id, text, status }) => ({ id, text, status })), [{ id: "a", text: "a edited", status: "done" }, { id: "c", text: "c", status: "todo" }]);
});

test("client: a field changed elsewhere stays a conflict after my move of the same task", async () => {
  const { server, gate, client, call, move, recover } = await todosClient();
  gate.down = true;
  await move("a", "review");
  await call("/api/todos/a/move", { method: "POST", body: JSON.stringify({ beforeId: null }) });
  await call("/api/todos/a", { method: "PATCH", body: JSON.stringify({ text: "mine" }) });
  server.state.todos[0].text = "theirs";
  await recover();
  await client.sync();
  assert.deepEqual(conflictFields(client), [{ text: { mine: "mine", server: "theirs", base: "a" } }]);
  assert.equal(server.state.todos[0].status, "review");
});

test("client: a first move whose answer is late or lost is still mine", async () => {
  const late = await todosClient();
  let release = null;
  late.gate.hold = new Promise((resolve) => { release = resolve; });
  const first = late.move("a", "review");
  await new Promise((resolve) => setTimeout(resolve, 5));
  late.gate.hold = null;
  late.gate.down = true;
  await late.move("a", "done");
  release();
  await first;
  await late.recover();
  await late.client.sync();
  assert.deepEqual(late.client.engine.conflicts(), []);
  assert.equal(late.server.state.todos[0].status, "done");

  const lost = await todosClient();
  lost.gate.down = true;
  await lost.move("a", "review");
  lost.server.state.todos[0].status = "review";
  await lost.move("b", "review");
  await lost.move("a", "done");
  await lost.recover();
  await lost.client.sync();
  assert.deepEqual(lost.client.engine.conflicts(), []);
  assert.equal(lost.server.state.todos[0].status, "done");
});

test("todos: a queue saved by an older version replays without a conflict with itself", async () => {
  const { server, client } = await todosClient();
  const change = (id, target, status) => ({ id, at: "2026-12-20T10:00:00.000Z", collection: "todos", type: "update", target, data: { status }, base: { status: "todo" }, title: target });
  client.engine.replaceOps([change("1", "a", "review"), change("2", "b", "review"), change("3", "a", "done")]);
  await client.sync();
  assert.deepEqual(client.engine.conflicts(), []);
  assert.deepEqual(statuses(server.state), { a: "done", b: "review", c: "todo" });
});
