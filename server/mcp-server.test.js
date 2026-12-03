// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpService, mcpRoute, TOOLS } from "./mcp-server.js";

function fakeApi(routes) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`unexpected ${method} ${path}`);
    return typeof handler === "function" ? handler(body) : handler;
  };
  return { api, calls };
}

const service = createMcpService({ version: "9.9.9", now: () => Date.parse("2026-11-22T12:00:00Z") });
const call = (name, args, api) => service.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { api, callerName: "MCP · test" });

test("initialize negotiates a supported protocol version", async () => {
  const reply = await service.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, {});
  assert.equal(reply.result.protocolVersion, "2025-06-18");
  assert.equal(reply.result.serverInfo.version, "9.9.9");
  const fallback = await service.handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, {});
  assert.equal(fallback.result.protocolVersion, "2025-11-25");
});

test("notifications get no reply and unknown methods an error", async () => {
  assert.equal(await service.handle({ jsonrpc: "2.0", method: "notifications/initialized" }, {}), null);
  assert.equal((await service.handle({ jsonrpc: "2.0", id: 3, method: "nope" }, {})).error.code, -32601);
  assert.equal((await service.handle({ id: 3, method: "ping" }, {})).error.code, -32600);
});

test("tools/list exposes schemas without implementation", async () => {
  const reply = await service.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, {});
  assert.equal(reply.result.tools.length, TOOLS.length);
  for (const tool of reply.result.tools) {
    assert.equal(tool.run, undefined);
    assert.equal(tool.scope, undefined);
    assert.equal(tool.inputSchema.type, "object");
  }
});

test("todos_list filters open todos by project name and adds short refs", async () => {
  const { api } = fakeApi({
    "GET /api/todos": { todos: [
      { id: "todo-1-abcd", text: "Ship HUD", status: "todo", projectId: "p1" },
      { id: "todo-2-ef01", text: "Old", status: "done", projectId: "p1" },
      { id: "todo-3-9999", text: "Other", status: "review", projectId: "p2" },
    ] },
    "GET /api/projects": { projects: [{ id: "p1", name: "Atlas" }, { id: "p2", name: "Orbit" }] },
  });
  const reply = await call("todos_list", { project: "atl" }, api);
  const data = JSON.parse(reply.result.content[0].text);
  assert.equal(data.total, 1);
  assert.deepEqual(data.todos.map((t) => [t.ref, t.project]), [["*ABCD", "Atlas"]]);
});

test("todo_update resolves a short ref and patches only given fields", async () => {
  const { api, calls } = fakeApi({
    "GET /api/todos": { todos: [{ id: "todo-1-abcd", status: "todo" }] },
    "PATCH /api/todos/todo-1-abcd": (body) => ({ todo: { id: "todo-1-abcd", text: "x", ...body } }),
  });
  const reply = await call("todo_update", { id: "*abcd", status: "done" }, api);
  assert.equal(reply.result.isError, undefined);
  assert.deepEqual(calls.at(-1).body, { status: "done" });
});

test("thread_send goes through /api/threads and thread_wait loops until the turn ends", async () => {
  let waits = 0;
  const { api, calls } = fakeApi({
    "POST /api/threads/Orbit/messages": { thread: { name: "Orbit" }, held: false, after: 3 },
    "GET /api/threads/Orbit/wait?timeout=25&after=3": () => (++waits < 2 ? { status: "timeout" } : { status: "done", reply: "Fait." }),
  });
  const sent = JSON.parse((await call("thread_send", { thread: "Orbit", message: "statut ?" }, api)).result.content[0].text);
  assert.equal(sent.after, 3);
  const done = JSON.parse((await call("thread_wait", { thread: "Orbit", after: 3, timeoutSeconds: 600 }, api)).result.content[0].text);
  assert.deepEqual([done.status, done.reply, waits], ["done", "Fait.", 2]);
  assert.deepEqual(calls[0].body, { message: "statut ?" });
});

test("a read-only token sees and runs only read tools", async () => {
  const list = await service.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { scope: "read" });
  const names = list.result.tools.map((tool) => tool.name);
  assert.ok(names.includes("thread_read") && names.includes("todos_list"));
  for (const name of ["thread_launch", "thread_send", "thread_stop", "todo_create", "power", "say"]) assert.ok(!names.includes(name), name);
  const { api, calls } = fakeApi({});
  const refused = await service.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "thread_send", arguments: { thread: "x", message: "y" } } }, { api, scope: "read" });
  assert.equal(refused.result.isError, true);
  assert.equal(calls.length, 0);
  const agents = await service.handle({ jsonrpc: "2.0", id: 3, method: "tools/list" }, { scope: "agents" });
  const agentNames = agents.result.tools.map((tool) => tool.name);
  assert.ok(agentNames.includes("thread_launch") && !agentNames.includes("power"));
});

test("tool errors come back as isError results, not protocol errors", async () => {
  const { api } = fakeApi({});
  const reply = await call("projects_list", {}, api);
  assert.equal(reply.result.isError, true);
  assert.equal((await call("missing", {}, api)).error.code, -32602);
});

test("a former built-in tool name is answered by the plugin that replaced it", async () => {
  const called = [];
  const pluginTools = { mcpTools: () => [], toolAlias: (name) => (name === "calendar" ? "p_noyau_calendar__calendar" : null), callTool: async (name, args) => { called.push([name, args]); return { result: [{ title: "Soon" }] }; } };
  const aliased = createMcpService({ version: "9.9.9", pluginTools });
  const reply = await aliased.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "calendar", arguments: { days: 3 } } }, { profileId: "p1" });
  assert.deepEqual(called, [["p_noyau_calendar__calendar", { days: 3 }]]);
  assert.match(reply.result.content[0].text, /Soon/);
  assert.equal((await aliased.handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "unknown_tool", arguments: {} } }, {})).error.code, -32602);
});

function fakeResponse() {
  const res = { statusCode: 200, headers: {}, body: undefined };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.end = () => res;
  return res;
}

test("route rejects foreign origins and non-POST methods", async () => {
  const route = mcpRoute({ service, apiFor: () => async () => ({}), allowedOrigins: () => ["https://192.168.1.11:4243"] });
  const foreign = fakeResponse();
  await route({ method: "POST", headers: { origin: "https://evil.example" }, body: { jsonrpc: "2.0", id: 1, method: "ping" } }, foreign);
  assert.equal(foreign.statusCode, 403);
  const get = fakeResponse();
  await route({ method: "GET", headers: {} }, get);
  assert.equal(get.statusCode, 405);
  const ok = fakeResponse();
  await route({ method: "POST", headers: {}, body: { jsonrpc: "2.0", id: 7, method: "ping" } }, ok);
  assert.deepEqual(ok.body, { jsonrpc: "2.0", id: 7, result: {} });
  const note = fakeResponse();
  await route({ method: "POST", headers: {}, body: { jsonrpc: "2.0", method: "notifications/initialized" } }, note);
  assert.equal(note.statusCode, 202);
});

test("usage returns per-model costs for the period, read scope, without overrides or edit flags", async () => {
  const { api, calls } = fakeApi({
    "GET /api/usage?period=30d": { status: "ok", period: "30d", totals: { cost: 2 }, overrides: { x: {} }, canEditPrices: true, unsplit: [], days: [{ day: "2026-11-25", cost: 2, tokens: 10, byProvider: {} }],
      models: [{ provider: "claude", model: "claude-opus-5-5", aliases: [], input: 1, output: 2, cacheWrite: 3, cacheRead: 4, messages: 1, cost: 2, priceSource: "default", price: { input: 4 } }] },
    "GET /api/usage?period=7d": { status: "pending", progress: {} },
  });
  const data = JSON.parse((await call("usage", { period: "30d" }, api)).result.content[0].text);
  assert.equal(data.models[0].cost, 2);
  assert.equal(data.models[0].price, undefined);
  assert.equal(data.overrides, undefined);
  assert.deepEqual(data.days, [{ day: "2026-11-25", cost: 2, tokens: 10 }]);
  assert.equal(JSON.parse((await call("usage", {}, api)).result.content[0].text).status, "pending");
  assert.equal(calls.length, 2);
  assert.equal(TOOLS.find((tool) => tool.name === "usage").scope, undefined);
});

test("notes tools search a project, read, append with version guard, and write needs the agents scope", async () => {
  const { api, calls } = fakeApi({
    "GET /api/projects": { projects: [{ id: "p-atlas", name: "Atlas" }] },
    "GET /api/notes?limit=20&project=p-atlas&q=api": { total: 1, notes: [{ id: "note-1", title: "API", projectId: "p-atlas", folder: "", tags: [], snippet: "…", updatedAt: 5 }] },
    "GET /api/notes/note-1": { note: { id: "note-1", title: "API", folder: "", tags: [], body: "Début\n\n", access: "owner", updatedAt: 5, backlinks: [] } },
    "PATCH /api/notes/note-1": (body) => ({ note: { id: "note-1", title: "API", updatedAt: 6, ...body } }),
  });
  const found = JSON.parse((await call("notes_search", { project: "atlas", query: "api" }, api)).result.content[0].text);
  assert.equal(found.notes[0].id, "note-1");
  await call("note_write", { id: "note-1", body: "Ajout", mode: "append" }, api);
  assert.deepEqual(calls.at(-1).body, { body: "Début\n\nAjout", baseUpdatedAt: 5 });
  const list = await service.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { scope: "read" });
  const names = list.result.tools.map((tool) => tool.name);
  assert.ok(names.includes("notes_search") && names.includes("note_read") && !names.includes("note_write"));
});
