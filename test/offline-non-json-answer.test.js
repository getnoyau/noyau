// SPDX-License-Identifier: AGPL-3.0-only
// The real api.js (loaded through Vite) in front of a fake server that a proxy can hide behind an HTML page.
import assert from "node:assert/strict";
import path from "node:path";
import test, { after, afterEach, before, beforeEach, mock } from "node:test";
import { createServer } from "vite";

const SIGN_IN_PAGE = "<!doctype html><title>Sign in</title><p>Sign in to continue.</p>";
const storage = new Map([["noyau:profile", "alex"]]);
let vite;
let server;
let client;
let api;
let isOnline = true;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const html = () => new Response(SIGN_IN_PAGE, { headers: { "Content-Type": "text/html" } });

function fakeServer() {
  const state = { actions: 0, todos: [{ id: "t1", text: "Buy bread", status: "todo", completed: false }], records: [{ id: "w1", text: "Sun", rev: 1 }], writes: [], answer: null };
  state.fetch = async (url, { method = "GET", body, signal } = {}) => {
    if (state.answer) return state.answer(signal);
    const data = body ? JSON.parse(body) : {};
    if (method !== "GET") state.writes.push(`${method} ${url}`);
    if (url === "/api/todos" && method === "POST") {
      const todo = { id: `t${state.todos.length + 1}`, status: "todo", completed: false, ...data };
      state.todos.push(todo);
      return json({ todo, todos: state.todos }, 201);
    }
    if (url === "/api/todos") return json({ todos: state.todos });
    if (url === "/api/plugins/wishes/actions/greet") { state.actions += 1; return json({ result: null }); }
    if (url === "/api/plugins/wishes/routes/list") return json({ wishes: ["Sun"] });
    if (url === "/api/plugins/wishes/routes/list.csv") return new Response("Sun", { headers: { "Content-Type": "text/csv; charset=utf-8" } });
    if (url === "/api/plugins/wishes/offline/wishes") return json({ records: state.records });
    if (url === "/api/todos/t1/comments") return json({ todos: state.todos }, 201);
    const todo = state.todos.find((item) => url === `/api/todos/${item.id}`);
    if (!todo) return json({ error: "Task not found." }, 404);
    if (method === "DELETE") { state.todos = state.todos.filter((item) => item !== todo); return new Response(null, { status: 204 }); }
    Object.assign(todo, data);
    return json({ todo, todos: state.todos });
  };
  return state;
}

before(async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "en", get onLine() { return isOnline; } } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) } });
  vite = await createServer({ root: path.resolve(import.meta.dirname, ".."), configFile: path.resolve(import.meta.dirname, "../vite.config.js"), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(() => vite.close());

// A new module each time: an empty queue and nothing saved yet.
beforeEach(async () => {
  isOnline = true;
  server = fakeServer();
  globalThis.fetch = (url, options) => server.fetch(url, options);
  vite.environments.ssr.moduleGraph.invalidateAll();
  ({ api, offline: client } = await vite.ssrLoadModule("/apps/web/src/app/api.js"));
  // Set once the module is loaded: api() announces what it saved, but the page's own listeners stay out.
  globalThis.window = { dispatchEvent() {} };
  // The tests replay by hand: no retry on its own, and none left behind to hold the process.
  mock.timers.enable({ apis: ["setTimeout"] });
  await api("/api/todos");
});

afterEach(() => { mock.timers.reset(); delete globalThis.window; });

const change = (url, method, body) => api(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const queued = () => client.engine.pending().map((op) => op.type);
const savedTexts = () => client.engine.snapshot("todos").todos.map((todo) => todo.text);
async function whileOffline(work) { isOnline = false; const result = await work(); isOnline = true; return result; }
async function replayBehindSignInPage() { server.answer = html; await client.sync(); }
async function replayOnServer() { server.answer = null; await client.sync(); }

test("an offline change met by an HTML page stays queued, then is sent once", async () => {
  await whileOffline(() => change("/api/todos/t1", "PATCH", { status: "done" }));
  await replayBehindSignInPage();
  assert.deepEqual(queued(), ["update"]);
  assert.deepEqual(client.engine.conflicts(), []);
  assert.equal(client.status().state, "offline");
  await replayOnServer();
  assert.deepEqual(queued(), []);
  assert.deepEqual(server.writes, ["PATCH /api/todos/t1"]);
  assert.equal(server.todos[0].status, "done");
});

test("a task created offline keeps its local id until the server has given the real one", async () => {
  const { todo } = await whileOffline(() => change("/api/todos", "POST", { text: "Call Lea" }));
  await replayBehindSignInPage();
  assert.deepEqual(queued(), ["create"]);
  assert.equal(client.engine.pending()[0].target, todo.id);
  await replayOnServer();
  assert.deepEqual(queued(), []);
  assert.equal(client.engine.realId(todo.id), "t2");
  await whileOffline(() => change(`/api/todos/${todo.id}`, "PATCH", { status: "done" }));
  await client.sync();
  assert.deepEqual(server.writes, ["POST /api/todos", "PATCH /api/todos/t2"]);
});

test("a task deleted offline is still deleted on the server afterwards, whose answer is a 204", async () => {
  await whileOffline(() => change("/api/todos/t1", "DELETE"));
  await replayBehindSignInPage();
  assert.deepEqual(queued(), ["delete"]);
  await replayOnServer();
  assert.deepEqual(queued(), []);
  assert.deepEqual(server.todos, []);
});

test("a read met by an HTML page leaves what is saved on the device as it was", async () => {
  client.setPlugins([{ id: "wishes", offline: { collections: [{ name: "wishes" }] } }]);
  const wishes = client.pluginCollection("wishes", "wishes");
  await wishes.pull();
  server.answer = html;
  await api("/api/todos");
  await assert.rejects(wishes.pull(), /Failed to fetch/);
  assert.deepEqual(savedTexts(), ["Buy bread"]);
  assert.deepEqual((await wishes.list()).map((record) => record.text), ["Sun"]);
});

test("an error answer without JSON is handled as before: 503 waits, 400 is refused", async () => {
  await whileOffline(() => change("/api/todos", "POST", { text: "Call Lea" }));
  server.answer = () => new Response(SIGN_IN_PAGE, { status: 503 });
  await client.sync();
  assert.deepEqual(queued(), ["create"]);
  assert.equal(client.engine.reachable, true);
  server.answer = () => new Response(SIGN_IN_PAGE, { status: 400 });
  await client.sync();
  assert.deepEqual(queued(), []);
  assert.equal(client.engine.conflicts()[0].kind, "rejected");
});

// The proxy lets the action through and only replaces its answer: replaying it would run it twice.
async function replayActionPassedOn() {
  client.setPlugins([{ id: "wishes", offline: { actions: ["greet"] } }]);
  await whileOffline(() => change("/api/plugins/wishes/actions/greet", "POST", { payload: { name: "Sam" } }));
  await whileOffline(() => change("/api/todos/t1", "PATCH", { status: "done" }));
  const real = server.fetch;
  server.fetch = async (url, options) => { const response = await real(url, options); return url.includes("/actions/") ? html() : response; };
  await client.sync();
  server.fetch = real;
}
const unconfirmed = () => client.engine.conflicts().map((conflict) => conflict.kind);

test("a replayed plugin action met by an HTML page is kept aside, not sent again, and holds nothing back", async () => {
  await replayActionPassedOn();
  assert.deepEqual([queued(), unconfirmed(), server.actions, server.todos[0].status], [[], ["unconfirmed"], 1, "done"]);
  await client.sync();
  assert.deepEqual([unconfirmed(), server.actions], [["unconfirmed"], 1]);
});

test("an unconfirmed action runs once more when retried, and never when dropped", async () => {
  await replayActionPassedOn();
  const [{ id }] = client.engine.conflicts();
  server.answer = html;
  await assert.rejects(client.resolve(id, "mine"));
  assert.deepEqual(unconfirmed(), ["unconfirmed"], "a retry without an answer keeps the choice open");
  server.answer = null;
  await client.resolve(id, "mine");
  assert.deepEqual([unconfirmed(), server.actions], [[], 2]);
  await replayActionPassedOn();
  await client.resolve(client.engine.conflicts()[0].id, "theirs");
  await client.sync();
  assert.deepEqual([unconfirmed(), server.actions], [[], 3]);
});

const creations = () => server.writes.filter((write) => write.startsWith("POST")).length;
// Reads work, but every write is carried out and answered by the page.
function hideWriteAnswers() {
  const real = server.fetch;
  server.fetch = async (url, options) => { const response = await real(url, options); return (options?.method || "GET") === "GET" ? response : html(); };
  return () => { server.fetch = real; };
}

test("ten syncs behind a sign-in page send a created task once; it is sent when the page is gone", async () => {
  await whileOffline(() => change("/api/todos", "POST", { text: "Call Lea" }));
  const sent = [];
  server.answer = html;
  const real = server.fetch;
  server.fetch = (url, options) => { sent.push(options.method); return real(url, options); };
  for (let count = 0; count < 10; count += 1) await client.sync();
  assert.deepEqual([sent.filter((method) => method === "POST").length, queued(), unconfirmed()], [1, ["create"], []]);
  await replayOnServer();
  assert.deepEqual([queued(), unconfirmed(), creations()], [[], [], 1]);
});

test("creations still answered by the page while reads work: two sends, then the user decides", async () => {
  for (const [url, body] of [["/api/todos", { text: "Call Lea" }], ["/api/todos/t1/comments", { text: "Two loaves" }]]) {
    server.writes = [];
    await whileOffline(() => change(url, "POST", body));
    const showAnswers = hideWriteAnswers();
    for (let count = 0; count < 10; count += 1) await client.sync();
    assert.deepEqual([creations(), queued(), unconfirmed()], [2, [], ["unconfirmed"]], url);
    showAnswers();
    const [{ id, local }] = client.engine.conflicts();
    await client.resolve(id, "mine");
    assert.deepEqual([creations(), unconfirmed()], [3, []], url);
    if (local.type === "create") assert.equal(client.engine.realId(local.target), "t4");
  }
});

test("an edit is replayed for as long as the page answers it, and settles", async () => {
  await whileOffline(() => change("/api/todos/t1", "PATCH", { status: "done" }));
  server.answer = html;
  for (let count = 0; count < 5; count += 1) await client.sync();
  assert.deepEqual([queued(), unconfirmed()], [["update"], []]);
  await replayOnServer();
  assert.deepEqual([queued(), unconfirmed(), server.todos[0].status], [[], [], "done"]);
});

const savedStatus = () => server.todos[0].status;
// The proxy lets the request through and only replaces the answer.
async function hideAnswers(work) {
  const real = server.fetch;
  server.fetch = async (url, options) => { await real(url, options); return html(); };
  await work();
  server.fetch = real;
  await client.sync();
}

test("an online change met by an HTML page goes to the queue, then is sent once", async () => {
  server.answer = html;
  const result = await change("/api/todos/t1", "PATCH", { status: "done" });
  assert.equal(result.offlineQueued, true);
  assert.equal(result.todos[0].status, "done");
  assert.deepEqual(queued(), ["update"]);
  assert.equal(savedStatus(), "todo");
  await replayOnServer();
  assert.deepEqual(queued(), []);
  assert.deepEqual(server.writes, ["PATCH /api/todos/t1"]);
  assert.equal(savedStatus(), "done");
});

test("a list read met by an HTML page shows the copy saved on the device", async () => {
  client.setPlugins([{ id: "wishes", offline: { routes: ["/list"] } }]);
  await api("/api/plugins/wishes/routes/list");
  server.answer = html;
  assert.deepEqual((await api("/api/todos")).todos.map((todo) => todo.text), ["Buy bread"]);
  assert.deepEqual(await api("/api/plugins/wishes/routes/list"), { wishes: ["Sun"] });
  assert.equal(client.status().state, "offline");
  server.answer = null;
  await api("/api/todos");
  assert.equal(client.status().state, "synced");
});

test("a text file sent by a plugin route is an answer of the server", async () => {
  client.setPlugins([{ id: "wishes", offline: { routes: ["/list.csv"] } }]);
  await api("/api/plugins/wishes/routes/list.csv");
  assert.equal(client.engine.reachable, true);
});

const NOT_RESPONDING = { network: true, status: 0, message: /isn.t responding|ne répond pas/ };
async function announcedSaves(work) {
  let saves = 0;
  globalThis.window = { dispatchEvent: (event) => { if (event.type === "noyau:settings-saved") saves += 1; } };
  await work();
  return saves;
}

for (const [name, url, method, body] of [
  ["an account deletion", "/api/auth/account", "DELETE", { password: "test" }],
  ["a vault entry", "/api/vault/entries", "POST", { name: "Mail" }],
  ["a message to an agent", "/api/sessions/s1/message", "POST", { text: "Go on" }],
  ["the order of the projects", "/api/projects/order", "PATCH", { ids: ["b", "a"] }],
]) {
  test(`${name} answered by an HTML page fails, and is neither queued nor announced as saved`, async () => {
    for (const answer of [html, () => new Response("", { status: 200 })]) {
      server.answer = answer;
      const saves = await announcedSaves(() => assert.rejects(change(url, method, body), NOT_RESPONDING));
      assert.deepEqual([saves, queued(), unconfirmed()], [0, [], []]);
    }
    server.answer = () => json({ ok: true });
    assert.equal(await announcedSaves(() => change(url, method, body)), 1);
  });
}

test("a read outside the offline layer answered by an HTML page fails instead of reading as empty", async () => {
  server.answer = html;
  await assert.rejects(api("/api/projects"), NOT_RESPONDING);
});

test("a 204 and a text file of any plugin route are answers of the server", async () => {
  server.answer = () => new Response(null, { status: 204 });
  assert.equal(await change("/api/auth/account", "DELETE"), null);
  for (const type of ["text/plain", "text/calendar", "text/csv; charset=utf-8", "text/markdown"]) {
    server.answer = () => new Response("Sun", { headers: { "Content-Type": type } });
    await api("/api/plugins/other/routes/export");
    await assert.rejects(api("/api/projects"), NOT_RESPONDING, type);
  }
  server.answer = html;
  await assert.rejects(api("/api/plugins/other/routes/export"), NOT_RESPONDING);
});

test("a change or a delete the proxy had passed on is replayed without a conflict", async () => {
  await hideAnswers(() => change("/api/todos/t1", "PATCH", { status: "done" }));
  assert.deepEqual([queued(), client.engine.conflicts(), savedStatus()], [[], [], "done"]);
  await hideAnswers(() => change("/api/todos/t1", "DELETE"));
  assert.deepEqual([queued(), client.engine.conflicts(), server.todos], [[], [], []]);
});

// This fake server ignores change ids, as an older Noyau does (test/change-id.test.js has the current one): twice on the list rather than not at all.
test("a task the proxy had passed on is created a second time by a server that ignores change ids", async () => {
  await hideAnswers(() => change("/api/todos", "POST", { text: "Call Lea" }));
  assert.deepEqual(queued(), []);
  assert.deepEqual(server.todos.map((todo) => todo.text), ["Buy bread", "Call Lea", "Call Lea"]);
});

test("an online plugin action met by an HTML page says so, and is set aside instead of queued", async () => {
  client.setPlugins([{ id: "wishes", offline: { actions: ["greet"] } }]);
  const real = server.fetch;
  server.fetch = async (url, options) => { await real(url, options); return html(); };
  await assert.rejects(change("/api/plugins/wishes/actions/greet", "POST", { payload: null }), /did not confirm|pas confirmé/);
  server.fetch = real;
  await client.sync();
  assert.deepEqual([queued(), unconfirmed(), server.actions], [[], ["unconfirmed"], 1]);
  await client.resolve(client.engine.conflicts()[0].id, "mine");
  assert.deepEqual([unconfirmed(), server.actions], [[], 2]);
});

test("a task sent online and answered by the page is sent once more, then the user decides", async () => {
  const showAnswers = hideWriteAnswers();
  const result = await change("/api/todos", "POST", { text: "Call Lea" });
  assert.equal(result.offlineQueued, true);
  for (let count = 0; count < 10; count += 1) await client.sync();
  assert.deepEqual([creations(), queued(), unconfirmed()], [2, [], ["unconfirmed"]]);
  showAnswers();
});

test("what waits for the user bears a name they know, and is counted apart from conflicts", async () => {
  client.setPlugins([{ id: "wishes", name: "Calendar", offline: { actions: ["add_subscription", "syncNow"] }, commands: [{ id: "sync-now", title: "Refresh all calendars" }] }]);
  server.answer = html;
  await assert.rejects(change("/api/plugins/wishes/actions/add_subscription", "POST", {}));
  server.answer = null;
  await api("/api/todos");
  server.answer = html;
  await assert.rejects(change("/api/plugins/wishes/actions/syncNow", "POST", {}));
  assert.deepEqual(client.engine.conflicts().map((conflict) => conflict.title), ["Calendar: Add subscription", "Refresh all calendars"]);
  await whileOffline(() => change("/api/todos/folders", "POST", { name: "Trips" }));
  await whileOffline(() => change("/api/notes", "POST", { title: "", body: "# Shopping\nMilk" }));
  assert.deepEqual(client.engine.pending().map((op) => op.title), ["Trips", "Shopping"]);
  assert.deepEqual([client.status().conflicts, client.status().unconfirmed], [2, 2]);
});
