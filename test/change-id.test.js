// SPDX-License-Identifier: AGPL-3.0-only
// The real api.js in front of the real server middleware: a proxy hides answers of changes that were made.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import test, { after, afterEach, before, beforeEach, mock } from "node:test";
import express from "express";
import { createServer } from "vite";
import { handledChanges } from "../apps/server/http/handled-changes.js";

const realFetch = globalThis.fetch;
const storage = new Map([["noyau:profile", "alex"]]);
let isOnline = true, isHidden = false;
let vite, directory, listener, state, api, client;
// setTimeout is replaced in these tests.
const pause = (ms) => new Promise((resolve) => { const end = performance.now() + ms; const look = () => (performance.now() > end ? resolve() : setImmediate(look)); look(); });

async function startServer(options = {}) {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: request.get("X-Noyau-Profile") || "alex" }; next(); });
  app.use("/api", handledChanges({ file: path.join(directory, "handled.json"), ...options }));
  app.use((request, _response, next) => { if (request.method !== "GET") state.runs += 1; next(); });
  app.get("/api/todos", (_request, response) => response.json({ todos: state.todos }));
  app.post("/api/todos", (request, response) => {
    if (state.refusals) { state.refusals -= 1; return response.status(503).json({ error: "Busy" }); }
    const todo = { id: `t${state.next += 1}`, status: "todo", ...request.body };
    state.todos.push(todo);
    return response.status(201).json({ todo, todos: state.todos });
  });
  app.post("/api/todos/:id/comments", (request, response) => { state.comments.push(request.body.text); response.status(201).json({ todos: state.todos }); });
  app.patch("/api/todos/:id", (request, response) => { const todo = Object.assign(state.todos.find((item) => item.id === request.params.id), request.body); response.json({ todo, todos: state.todos }); });
  app.get("/api/notes", (_request, response) => response.json({ notes: state.notes }));
  app.post("/api/notes", (request, response) => { const note = { id: `n${state.next += 1}`, updatedAt: 1, ...request.body }; state.notes.push(note); response.status(201).json({ note }); });
  app.post("/api/plugins/wishes/actions/greet", async (_request, response) => { state.greetings += 1; if (state.slowMs === Infinity) return; if (state.slowMs) await pause(state.slowMs); response.json({ result: "secret" }); });
  app.post("/api/plugins/wishes/actions/quiet", (_request, response) => { state.greetings += 1; response.status(200).end(); });
  listener = await new Promise((resolve) => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
}
const stopServer = () => new Promise((resolve) => { listener.closeAllConnections(); listener.close(resolve); });
// Not fetch(): its connections wait on setTimeout, which these tests replace.
const send = (url, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port: listener.address().port, path: url, method, headers, agent: false }, async (response) => {
    try { resolve(new Response(await text(response), { status: response.statusCode, headers: { "Content-Type": response.headers["content-type"] || "" } })); } catch (error) { reject(error); }
  });
  request.on("error", reject);
  request.end(body);
});

before(async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "en", get onLine() { return isOnline; } } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) } });
  vite = await createServer({ root: path.resolve(import.meta.dirname, ".."), configFile: path.resolve(import.meta.dirname, "../vite.config.js"), appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(() => vite.close());

beforeEach(async () => {
  isOnline = true; isHidden = false;
  state = { next: 0, runs: 0, refusals: 0, todos: [], notes: [], comments: [], greetings: 0 };
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "change-id-"));
  await startServer();
  globalThis.fetch = async (url, options) => { const response = await send(url, options); return isHidden && options.method !== "GET" && options.method ? new Response("<title>Sign in</title>", { headers: { "Content-Type": "text/html" } }) : response; };
  vite.environments.ssr.moduleGraph.invalidateAll();
  ({ api, offline: client } = await vite.ssrLoadModule("/apps/web/src/app/api.js"));
  globalThis.window = { dispatchEvent() {} };
  mock.timers.enable({ apis: ["setTimeout"] });
  await api("/api/todos");
  await api("/api/notes");
  client.setPlugins([{ id: "wishes", offline: { actions: ["greet"] } }]);
});
afterEach(async () => { mock.timers.reset(); delete globalThis.window; globalThis.fetch = realFetch; await stopServer(); await fs.rm(directory, { recursive: true, force: true }); });

const post = (url, body) => api(url, { method: "POST", body: JSON.stringify(body) });
const waiting = () => [client.engine.pending().length, client.engine.conflicts().length];
async function hidden(work) { isHidden = true; try { return await work(); } finally { isHidden = false; } }

test("a task, a note and a comment whose answers were hidden are sent again and made once", async () => {
  await hidden(() => post("/api/todos", { text: "Call Lea" }));
  await client.sync();
  await hidden(() => post("/api/todos/t1/comments", { text: "Two loaves" }));
  await client.sync();
  await hidden(() => post("/api/notes", { title: "Trip", body: "Boat" }));
  await client.sync();
  assert.deepEqual([state.todos.length, state.comments, state.notes.length, waiting()], [1, ["Two loaves"], 1, [0, 0]]);
});

test("a plugin action set aside and retried by the user runs once", async () => {
  await hidden(() => assert.rejects(post("/api/plugins/wishes/actions/greet", { payload: null })));
  await client.resolve(client.engine.conflicts()[0].id, "mine");
  assert.deepEqual([state.greetings, waiting()], [1, [0, 0]]);
  isOnline = false; await post("/api/plugins/wishes/actions/greet", { payload: null }); isOnline = true;
  await hidden(() => client.sync());
  await client.resolve(client.engine.conflicts()[0].id, "mine");
  assert.equal(state.greetings, 2);
});

test("a task deleted before its second sending does not come back", async () => {
  await hidden(() => post("/api/todos", { text: "Call Lea" }));
  state.todos = [];
  await client.sync();
  assert.deepEqual([state.todos, waiting()], [[], [0, 0]]);
});

test("an edit made while the creation waits for its second sending is not lost", async () => {
  const { todo } = await hidden(() => post("/api/todos", { text: "Call Lea" }));
  isOnline = false; await api(`/api/todos/${todo.id}`, { method: "PATCH", body: JSON.stringify({ text: "Call Nora" }) }); isOnline = true;
  await client.sync();
  assert.deepEqual([state.todos.map((item) => item.text), waiting()], [["Call Nora"], [0, 0]]);
});

test("an edit made after a gateway answered 504 for a creation that was made is not lost", async () => {
  isOnline = false; const { todo } = await post("/api/todos", { text: "Call Lea" }); isOnline = true;
  const direct = globalThis.fetch;
  globalThis.fetch = async (url, options) => { const response = await direct(url, options); return options.method === "POST" ? new Response("{\"error\":\"Gateway timeout\"}", { status: 504, headers: { "Content-Type": "application/json" } }) : response; };
  await client.sync();
  globalThis.fetch = direct;
  isOnline = false; await api(`/api/todos/${todo.id}`, { method: "PATCH", body: JSON.stringify({ text: "Call Nora" }) }); isOnline = true;
  await client.sync();
  assert.deepEqual([state.todos.map((item) => item.text), waiting()], [["Call Nora"], [0, 0]]);
});

const withId = (id, extra = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", "X-Noyau-Change": id, ...extra }, body: "{\"text\":\"Bread\"}" });

test("the server remembers across a restart, answers with the first id, and writes no content down", async () => {
  await send("/api/todos", withId("change-0001"));
  await send("/api/plugins/wishes/actions/greet", withId("change-0001"));
  await stopServer(); await startServer();
  const again = await send("/api/todos", withId("change-0001"));
  assert.deepEqual([again.status, await again.json()], [201, { todo: { id: "t1" }, isAlreadyHandled: true }]);
  assert.equal(state.runs, 2);
  assert.doesNotMatch(await fs.readFile(path.join(directory, "handled.json"), "utf8"), /Bread|secret|alex/);
});

test("two sendings at once run once; another account, another id or a refusal does run", async () => {
  await Promise.all([send("/api/todos", withId("change-0002")), send("/api/todos", withId("change-0002"))]);
  assert.equal(state.todos.length, 1);
  await send("/api/todos", withId("change-0002", { "X-Noyau-Profile": "lea" }));
  await send("/api/todos", withId("change-0003"));
  assert.equal(state.todos.length, 3);
  state.refusals = 1;
  assert.equal((await send("/api/todos", withId("change-0004"))).status, 503);
  assert.equal((await send("/api/todos", withId("change-0004"))).status, 201);
  assert.equal(state.todos.length, 4);
});

const GREET = "/api/plugins/wishes/actions/greet";
const cutAfter = (ms, url, { method, headers, body }) => new Promise((resolve) => {
  const request = http.request({ host: "127.0.0.1", port: listener.address().port, path: url, method, headers, agent: false });
  request.on("error", resolve);
  request.end(body);
  void pause(ms).then(() => request.destroy(new Error("cut")));
});

test("an action whose sender left while it ran is not run again", async () => {
  state.slowMs = 300;
  await cutAfter(100, GREET, withId("change-0005"));
  assert.equal((await send(GREET, withId("change-0005"))).status, 200);
  assert.equal(state.greetings, 1);
});

test("an id is free again after an answer without a body, and after a change that never ends", async () => {
  await send("/api/plugins/wishes/actions/quiet", withId("change-0006"));
  await send("/api/plugins/wishes/actions/quiet", withId("change-0006"));
  assert.equal(state.greetings, 2);
  mock.timers.reset();
  await stopServer(); await startServer({ abandonedMs: 50 });
  state.slowMs = Infinity;
  await cutAfter(100, GREET, withId("change-0007"));
  state.slowMs = 0;
  assert.equal((await send(GREET, withId("change-0007"))).status, 200);
  assert.equal(state.greetings, 4);
});

test("an account in a loop pushes out its own ids only, the oldest first", async () => {
  await stopServer(); await startServer({ maxPerAccount: 3 });
  const lea = { "X-Noyau-Profile": "lea" };
  await send("/api/todos", withId("change-lea1", lea));
  for (let count = 1; count <= 6; count += 1) await send("/api/todos", withId(`change-loop${count}`));
  assert.equal(state.todos.length, 7);
  await send("/api/todos", withId("change-lea1", lea));
  await send("/api/todos", withId("change-loop4"));
  assert.equal(state.todos.length, 7);
  await send("/api/todos", withId("change-loop3"));
  assert.equal(state.todos.length, 8);
});

test("a file that cannot be read for a moment lets changes run, then protects them again", async () => {
  const file = path.join(directory, "handled.json");
  await fs.mkdir(file);
  assert.equal((await send("/api/todos", withId("change-0008"))).status, 201);
  await fs.rmdir(file);
  await send("/api/todos", withId("change-0009"));
  await send("/api/todos", withId("change-0009"));
  assert.equal(state.todos.length, 2);
});
