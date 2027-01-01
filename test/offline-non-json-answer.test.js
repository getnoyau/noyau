// SPDX-License-Identifier: AGPL-3.0-only
// The real api.js (loaded through Vite) in front of a fake server that a proxy can hide behind an HTML page.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, afterEach, before, beforeEach, mock } from "node:test";
import { createServer } from "vite";

const SIGN_IN_PAGE = "<!doctype html><title>Sign in</title><p>Sign in to continue.</p>";
const storage = new Map([["noyau:profile", "alex"]]);
let vite;
let viteCache;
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
  // A cache of its own: the checkout's may be in use by the dev server of the screen tests, which then loses its modules.
  viteCache = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-vite-"));
  vite = await createServer({ cacheDir: viteCache, root: path.resolve(import.meta.dirname, ".."), configFile: path.resolve(import.meta.dirname, "../vite.config.js"), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(async () => { await vite.close(); await fs.rm(viteCache, { recursive: true, force: true }); });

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

const creations = () => server.writes.filter((write) => write.startsWith("POST")).length;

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

const savedStatus = () => server.todos[0].status;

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
