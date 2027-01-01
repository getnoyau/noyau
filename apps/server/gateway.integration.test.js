// SPDX-License-Identifier: AGPL-3.0-only
// End to end on ephemeral ports: client -> /v1 gateway -> fake OpenAI-compatible upstream server.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { createGateway } from "./gateway-routes.js";

const UPSTREAM_KEY = ["sk", "upstream-atlas-0123456789abcdef"].join("-"); // assembled: secret scanners do not mistake it for a real key
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const listen = (app) => new Promise((resolve) => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });

function fakeUpstream() {
  const seen = { headers: [], bodies: [], closed: [] };
  const app = express();
  app.use(express.json({ limit: "20mb" }));
  app.use((request, response, next) => {
    seen.headers.push({ ...request.headers });
    if (request.body) seen.bodies.push(request.body);
    if (request.headers.authorization !== `Bearer ${UPSTREAM_KEY}`) return response.status(401).json({ error: { message: `Bad key ${request.headers.authorization}` } });
    next();
  });
  app.get("/v1/models", (_request, response) => response.json({ object: "list", data: [{ id: "atlas-7b" }, { id: "orbit-embed" }, { id: "slow" }, { id: "broken" }] }));
  app.post("/v1/chat/completions", async (request, response) => {
    const { model, stream } = request.body;
    if (model === "broken") return response.status(500).json({ error: { message: `crash while using ${UPSTREAM_KEY}` } });
    if (!stream) return response.json({ id: "c1", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content: "Bonjour Atlas" }, finish_reason: request.body.stop?.[0] === "FILTER" ? "content_filter" : "stop" }], usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 } });
    response.setHeader("Content-Type", "text/event-stream");
    response.flushHeaders();
    let closed = false;
    response.on("close", () => { closed = true; seen.closed.push(model); });
    const pieces = model === "slow" ? ["Un", "deux"] : ["Bon", "jour", " Orbit"];
    for (const [index, piece] of pieces.entries()) {
      if (closed) return;
      response.write(`data: ${JSON.stringify({ id: "s1", object: "chat.completion.chunk", model, choices: [{ index: 0, delta: { content: piece }, finish_reason: index === pieces.length - 1 ? "stop" : null }] })}\n\n`);
      await sleep(model === "slow" ? 5_000 : 120);
    }
    if (request.body.stream_options?.include_usage) response.write(`data: ${JSON.stringify({ id: "s1", object: "chat.completion.chunk", model, choices: [], usage: { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 } })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  app.post("/v1/completions", (request, response) => response.json({ id: "t1", object: "text_completion", model: request.body.model, choices: [{ index: 0, text: "suite", finish_reason: "stop" }], usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 } }));
  app.post("/v1/embeddings", (request, response) => response.json({ object: "list", model: request.body.model, data: [{ object: "embedding", index: 0, embedding: [0.1, 0.2] }], usage: { prompt_tokens: 6, total_tokens: 6 } }));
  return { app, seen };
}

async function setup({ userRule } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-gateway-"));
  const upstream = fakeUpstream();
  const upstreamServer = await listen(upstream.app);
  const people = { boss: { name: "Atlas", role: "admin" }, lea: { name: "Orbit", role: "user" }, gone: { name: "Ancien", role: "user", disabled: true } };
  const profiles = {
    get: (id) => people[id] || null,
    isActive: (id) => Boolean(people[id] && !people[id].disabled),
    isAdmin: (id) => people[id]?.role === "admin" && !people[id].disabled,
    list: () => Object.entries(people).map(([id, profile]) => ({ id, ...profile })),
  };
  const warnings = [];
  const gateway = await createGateway({ dataDir: dir, profiles, log: { warn: (line) => warnings.push(line) } });
  await gateway.providers.create({ name: "Atlas local", kind: "openai", baseUrl: `http://127.0.0.1:${upstreamServer.address().port}/v1`, apiKey: UPSTREAM_KEY, models: ["atlas-7b", "orbit-embed", "slow", "broken"] });
  await gateway.policy.set({ enabled: true, maxBodyMb: 1, roles: { admin: { models: null, rpm: null, tokensPerDay: null }, user: userRule || { models: ["atlas-*", "orbit-embed"], rpm: 100, tokensPerDay: 10_000 } } });
  const app = express();
  app.use("/v1", gateway.relay);
  app.use("/api", express.json(), (request, _response, next) => { request.profile = { id: request.headers["x-test-profile"] }; next(); });
  app.use("/api/gateway", gateway.api);
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = await listen(app);
  const base = `http://127.0.0.1:${server.address().port}`;
  const userKey = (await gateway.keys.create("lea", { name: "OpenCode portable" })).key;
  const adminKey = (await gateway.keys.create("boss", { name: "Aider" })).key;
  const call = (key, method, url, body, extra = {}) => fetch(`${base}${url}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...extra }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const close = () => { server.close(); upstreamServer.close(); server.closeAllConnections?.(); upstreamServer.closeAllConnections?.(); };
  return { dir, gateway, upstream, base, call, userKey, adminKey, close, warnings };
}

test("keys: wrong, expired or disabled-account keys get OpenAI-style 401; models list honours the rule", async (t) => {
  const env = await setup();
  t.after(env.close);
  for (const key of ["nope", `ny_${"0".repeat(16)}_${"a".repeat(43)}`, env.userKey.slice(0, -1) + (env.userKey.endsWith("A") ? "B" : "A")]) {
    const response = await env.call(key, "GET", "/v1/models");
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.error.code, "invalid_api_key");
    assert.equal(body.error.type, "invalid_request_error");
  }
  assert.equal((await fetch(`${env.base}/v1/models?token=${env.userKey}`)).status, 401, "query-string keys are ignored");
  const models = await (await env.call(env.userKey, "GET", "/v1/models")).json();
  assert.equal(models.object, "list");
  assert.deepEqual(models.data.map((model) => model.id).sort(), ["atlas-7b", "orbit-embed"]);
  assert.equal(models.data[0].owned_by, "Atlas local");
  assert.equal((await env.call(env.adminKey, "GET", "/v1/models")).status, 200);
  assert.equal((await (await env.call(env.adminKey, "GET", "/v1/models")).json()).data.length, 4);
  assert.equal((await env.call(env.userKey, "GET", "/v1/models/slow")).status, 404);
  // The profile is fixed by the key: no header can switch it.
  const spoof = await env.call(env.userKey, "POST", "/v1/chat/completions", { model: "slow", messages: [{ role: "user", content: "x" }] }, { "x-noyau-profile": "boss" });
  assert.equal(spoof.status, 403);
});

test("the upstream key never leaks: not to clients, not to the browser, not in files or logs", async (t) => {
  const env = await setup();
  t.after(env.close);
  const seen = [];
  const grab = async (response) => { const text = await response.text(); seen.push(text, JSON.stringify([...response.headers])); return text; };
  await grab(await env.call(env.adminKey, "POST", "/v1/chat/completions", { model: "broken", messages: [{ role: "user", content: "x" }] }));
  assert.match(seen[0], /upstream_error/);
  await grab(await env.call(env.adminKey, "GET", "/v1/models"));
  await grab(await env.call(env.adminKey, "POST", "/v1/chat/completions", { model: "atlas-7b", messages: [{ role: "user", content: "x" }] }));
  await grab(await fetch(`${env.base}/api/gateway/admin/overview`, { headers: { "x-test-profile": "boss" } }));
  const providerId = env.gateway.providers.list()[0].id;
  await grab(await fetch(`${env.base}/api/gateway/admin/providers/test`, { method: "POST", headers: { "x-test-profile": "boss", "content-type": "application/json" }, body: JSON.stringify({ id: providerId }) }));
  // A wrong key makes the upstream echo it back: the gateway must mask it.
  const port = new URL(env.gateway.providers.upstream(env.gateway.providers.get(providerId)).base).port;
  const wrong = await env.gateway.providers.test({ name: "Essai", kind: "openai", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: ["sk", "wrong-orbit-key-123456"].join("-") });
  assert.equal(wrong.ok, false);
  assert.doesNotMatch(JSON.stringify(wrong), /sk-wrong-orbit-key/);
  const overview = JSON.parse(seen[seen.length - 4]);
  assert.equal(overview.providers[0].hasApiKey, true);
  assert.equal(overview.providers[0].apiKeySealed, undefined);
  await env.gateway.usage.flush();
  for (const name of await fs.readdir(path.join(env.dir, "gateway"))) {
    const file = path.join(env.dir, "gateway", name);
    // An atomic write's temporary file can be renamed between readdir and stat: its final file is checked instead.
    const stat = await fs.stat(file).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
    if (!stat) continue;
    assert.equal(stat.mode & 0o777, 0o600, `${name} is 0600`);
    seen.push(await fs.readFile(file, "latin1"));
  }
  seen.push(...env.warnings);
  for (const text of seen) assert.ok(!text.includes(UPSTREAM_KEY), "upstream key found in output");
  // And the caller's ny_ key never reaches the upstream server.
  for (const headers of env.upstream.seen.headers) assert.ok(!JSON.stringify(headers).includes("ny_"));
});
