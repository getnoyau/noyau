// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createMcpService, mcpRoute } from "./mcp-server.js";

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

function fakeResponse() {
  const res = { statusCode: 200, headers: {}, body: undefined };
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.end = () => res;
  return res;
}

test("route rejects foreign origins and non-POST methods", async () => {
  const route = mcpRoute({ service, apiFor: () => async () => ({}), allowedOrigins: () => ["https://192.0.2.10:4243"] });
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
