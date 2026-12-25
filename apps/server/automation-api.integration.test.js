// SPDX-License-Identifier: AGPL-3.0-only
// End to end on an ephemeral port: API token → scope filter → /api/threads and /api/mcp (loopback callback).
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { ApiTokenService, apiTokenAllows } from "./api-tokens.js";
import { createMcpService, mcpRoute } from "./mcp-server.js";
import { threadRoutes } from "./thread-routes.js";

async function setup() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-automation-api-"));
  const tokens = new ApiTokenService({ file: path.join(dir, "t.json"), profiles: { get: (id) => (id === "alex" ? { id } : null) } });
  await tokens.load();
  const launched = [];
  const threads = {
    list: async () => [{ id: "a1", name: "Worker", status: "available", supervised: true }],
    start: async (profileId, options) => { launched.push({ profileId, ...options }); return { thread: { id: "a2", name: "Nouveau" }, after: 0 }; },
    send: async (profileId, id, options) => ({ thread: { id, name: id }, held: false, after: 1, echo: options }),
    show: async () => { throw new Error("Agent introuvable"); },
    wait: async () => ({ status: "done", reply: "ok" }),
    stop: async () => ({ stopped: true }),
  };
  const app = express();
  app.use(express.json());
  app.use("/api", (request, response, next) => {
    const auth = tokens.authenticate(String(request.headers.authorization || "").replace(/^Bearer /, ""));
    if (!auth) return response.status(401).json({ error: "Non autorisé" });
    if (!apiTokenAllows({ method: request.method, url: request.originalUrl, scope: auth.scope })) return response.status(403).json({ error: "refusé" });
    Object.assign(request, { profile: { id: auth.profileId }, apiTokenId: auth.tokenId, apiTokenName: auth.name, apiTokenScope: auth.scope });
    next();
  });
  app.use("/api/threads", threadRoutes({ threads }));
  let base;
  const apiFor = (request) => async (method, apiPath, body) => {
    const response = await fetch(`${base}${apiPath}`, { method, headers: { authorization: request.headers.authorization, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  };
  app.all("/api/mcp", mcpRoute({ service: createMcpService({ version: "t" }), apiFor }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  const call = (token, method, url, body) => fetch(`${base}${url}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { tokens, launched, call, close: () => server.close() };
}

test("scopes hold over real HTTP, and MCP tools reach /api/threads with the caller's token", async (t) => {
  const env = await setup();
  t.after(env.close);
  const read = (await env.tokens.create("alex", { name: "Lecteur", scope: "read" })).token;
  const agents = (await env.tokens.create("alex", { name: "CI", scope: "agents" })).token;

  assert.equal((await env.call(read, "GET", "/api/threads")).status, 200);
  assert.equal((await env.call(read, "POST", "/api/threads", { prompt: "x" })).status, 403);
  assert.equal((await env.call("nyk_0000000000000000_" + "a".repeat(43), "GET", "/api/threads")).status, 401);
  assert.equal((await env.call(agents, "GET", "/api/threads/ghost")).status, 404);

  const created = await env.call(agents, "POST", "/api/threads", { prompt: "Analyse", cwd: "/etc", yolo: true });
  assert.equal(created.status, 201);
  assert.deepEqual([env.launched[0].full, env.launched[0].callerName], [false, "MCP · CI"]);

  const rpc = (token, method, params) => env.call(token, "POST", "/api/mcp", { jsonrpc: "2.0", id: 1, method, params }).then((r) => r.json());
  const readTools = (await rpc(read, "tools/list")).result.tools.map((tool) => tool.name);
  assert.ok(readTools.includes("thread_list") && !readTools.includes("thread_send"));
  const sent = await rpc(agents, "tools/call", { name: "thread_send", arguments: { thread: "a1", message: "statut ?" } });
  const payload = JSON.parse(sent.result.content[0].text);
  assert.deepEqual([payload.after, payload.echo.outside, payload.echo.callerName, payload.echo.byPerson], [1, true, "MCP · CI", false]);
});

test("a message to a thread counts as a person's only from the app or the CLI outside an agent", async (t) => {
  const app = express();
  app.use(express.json(), (request, _response, next) => { Object.assign(request, { profile: { id: "alex" }, agentSessionId: request.get("x-test-agent") || null }); next(); });
  app.use("/api/threads", threadRoutes({ threads: { send: async (_profileId, _id, options) => options } }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  const byPerson = async (headers) => (await (await fetch(`http://127.0.0.1:${server.address().port}/api/threads/a1/messages`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" })).json()).byPerson;
  assert.deepEqual(await Promise.all([{}, { "x-noyau-caller-name": "CLI" }].map(byPerson)), [true, true]);
  assert.deepEqual(await Promise.all([{ "x-noyau-caller-name": "Agent CLI" }, { "x-noyau-caller": "MCP", "x-noyau-caller-name": "MCP" }, { "x-test-agent": "noyau-a" }].map(byPerson)), [false, false, false]);
});

test("webhook receiver over real HTTP: raw body signature, 413 above 1 MiB, API tokens cannot manage automations", async (t) => {
  const { AutomationService, automationSecretKey } = await import("./automations.js");
  const { automationRoutes, webhookReceiver } = await import("./automation-routes.js");
  const crypto = await import("node:crypto");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-webhook-http-"));
  const started = [];
  const automations = new AutomationService({ file: path.join(dir, "a.json"), secretKey: automationSecretKey("m"), threads: { start: async (_p, options) => { started.push(options); return { thread: { id: "t1", name: "x" } }; } } });
  await automations.load();
  const { task, secret } = await automations.create("alex", { name: "GH", prompt: "PR {{body.n}}", trigger: { type: "webhook" }, webhook: { signature: { required: true } } });
  const app = express();
  app.use("/api/webhooks", webhookReceiver({ automations }));
  app.use("/api", express.json(), (request, _response, next) => { Object.assign(request, { profile: { id: "alex" }, apiTokenId: request.get("x-token") || undefined }); next(); });
  app.use("/api/automations", automationRoutes({ automations }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  // Whitespace and key order preserved: the signature covers the received bytes, not a rewritten JSON.
  const body = '{ "n": 42,   "z": true }';
  const signature = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
  const post = (payload, headers) => fetch(`${base}${task.webhook.path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: payload });
  assert.equal((await post(body, { "x-hub-signature-256": signature })).status, 202);
  assert.match(started[0].prompt, />42</);
  assert.equal((await post(body, { "x-hub-signature-256": "sha256=" + "0".repeat(64) })).status, 401);
  assert.equal((await post("x".repeat(1_100_000), {})).status, 413);
  assert.equal((await fetch(`${base}/api/automations`, { headers: { "x-token": "tok" } })).status, 403);
  const listed = await (await fetch(`${base}/api/automations`)).json();
  assert.equal(JSON.stringify(listed).includes(secret), false);
});
