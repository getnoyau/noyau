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

test("streaming is relayed event by event, usage logged and the usage chunk hidden unless asked", async (t) => {
  const env = await setup();
  t.after(env.close);
  const started = Date.now();
  const response = await env.call(env.userKey, "POST", "/v1/chat/completions", { model: "atlas-7b", stream: true, messages: [{ role: "user", content: "Salut" }] });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/event-stream/);
  const reader = response.body.getReader();
  const first = await reader.read();
  const firstAt = Date.now() - started;
  let text = new TextDecoder().decode(first.value);
  for (let part = await reader.read(); !part.done; part = await reader.read()) text += new TextDecoder().decode(part.value);
  const total = Date.now() - started;
  assert.ok(firstAt < total - 150, `first chunk (${firstAt} ms) must arrive well before the end (${total} ms)`);
  const events = text.split("\n\n").filter(Boolean);
  assert.equal(events.at(-1), "data: [DONE]");
  const payloads = events.slice(0, -1).map((event) => JSON.parse(event.slice(6)));
  assert.equal(payloads.map((chunk) => chunk.choices[0]?.delta?.content).join(""), "Bonjour Orbit");
  assert.ok(payloads.every((chunk) => !chunk.usage), "usage chunk stripped when the client did not ask for it");
  assert.equal(env.upstream.seen.bodies.at(-1).stream_options.include_usage, true);
  await env.gateway.usage.flush();
  const entry = env.gateway.usage.entries.at(-1);
  assert.deepEqual({ model: entry.model, profileId: entry.profileId, promptTokens: entry.promptTokens, completionTokens: entry.completionTokens, stream: entry.stream, status: entry.status, estimated: entry.estimated }, { model: "atlas-7b", profileId: "lea", promptTokens: 20, completionTokens: 3, stream: true, status: 200, estimated: false });

  const withUsage = await (await env.call(env.userKey, "POST", "/v1/chat/completions", { model: "atlas-7b", stream: true, stream_options: { include_usage: true }, messages: [{ role: "user", content: "Salut" }] })).text();
  assert.match(withUsage, /"usage":\{"prompt_tokens":20/);
});

test("a client that hangs up cancels the upstream request", async (t) => {
  const env = await setup();
  t.after(env.close);
  const controller = new AbortController();
  const response = await env.call(env.adminKey, "POST", "/v1/chat/completions", { model: "slow", stream: true, messages: [{ role: "user", content: "long" }] }, {});
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  controller.abort();
  for (let waited = 0; !env.upstream.seen.closed.includes("slow") && waited < 2_000; waited += 25) await sleep(25);
  assert.ok(env.upstream.seen.closed.includes("slow"), "upstream saw the connection close");
  for (let waited = 0; !env.gateway.usage.entries.some((entry) => entry.model === "slow") && waited < 2_000; waited += 25) await sleep(25);
  const entry = env.gateway.usage.entries.find((item) => item.model === "slow");
  assert.equal(entry.cancelled, true);
});

test("forbidden model, unknown model, rate limit and daily token limit answer in OpenAI format", async (t) => {
  const env = await setup({ userRule: { models: ["atlas-*"], rpm: 3, tokensPerDay: 30 } });
  t.after(env.close);
  const chat = (model) => env.call(env.userKey, "POST", "/v1/chat/completions", { model, messages: [{ role: "user", content: "x" }] });
  const forbidden = await chat("orbit-embed");
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error.code, "model_not_allowed");
  const unknown = await chat("ghost");
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error.code, "model_not_found");
  assert.equal((await chat("atlas-7b")).status, 200);
  assert.equal((await chat("atlas-7b")).status, 200);
  // 14 + 14 = 28 tokens < 30: still allowed; the limiter counts the third request.
  assert.equal((await chat("atlas-7b")).status, 200);
  const limited = await chat("atlas-7b");
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error.code, "rate_limit_exceeded");
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  env.gateway.limiter.hits.clear();
  const daily = await chat("atlas-7b");
  assert.equal(daily.status, 429);
  assert.equal((await daily.json()).error.code, "daily_token_limit_exceeded");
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

test("completions, embeddings, body limit and Anthropic-style /v1/messages", async (t) => {
  const env = await setup();
  t.after(env.close);
  const completion = await (await env.call(env.userKey, "POST", "/v1/completions", { model: "atlas-7b", prompt: "Il était" })).json();
  assert.equal(completion.choices[0].text, "suite");
  const embedding = await (await env.call(env.userKey, "POST", "/v1/embeddings", { model: "orbit-embed", input: "bonjour" })).json();
  assert.deepEqual(embedding.data[0].embedding, [0.1, 0.2]);
  const huge = await env.call(env.userKey, "POST", "/v1/chat/completions", JSON.stringify({ model: "atlas-7b", messages: [{ role: "user", content: "x".repeat(1_200_000) }] }));
  assert.equal(huge.status, 413);
  assert.equal((await huge.json()).error.code, "request_too_large");
  const bad = await env.call(env.userKey, "POST", "/v1/chat/completions", "{nope");
  assert.equal(bad.status, 400);

  const message = await (await fetch(`${env.base}/v1/messages`, { method: "POST", headers: { "x-api-key": env.userKey, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: "atlas-7b", max_tokens: 50, system: "Sois bref.", messages: [{ role: "user", content: "Salut" }] }) })).json();
  assert.equal(message.type, "message");
  assert.equal(message.content[0].text, "Bonjour Atlas");
  assert.deepEqual(message.usage, { input_tokens: 11, output_tokens: 3 });
  assert.equal(env.upstream.seen.bodies.at(-1).messages[0].content, "Sois bref.");

  const filtered = await (await fetch(`${env.base}/v1/messages`, { method: "POST", headers: { "x-api-key": env.userKey, "content-type": "application/json" }, body: JSON.stringify({ model: "atlas-7b", max_tokens: 50, stop_sequences: ["FILTER"], messages: [{ role: "user", content: "Salut" }] }) })).json();
  assert.equal(message.stop_reason, "end_turn");
  assert.equal(filtered.stop_reason, "refusal", "a filtered answer is not reported as a normal end");

  const streamed = await (await fetch(`${env.base}/v1/messages`, { method: "POST", headers: { "x-api-key": env.userKey, "content-type": "application/json" }, body: JSON.stringify({ model: "atlas-7b", max_tokens: 50, stream: true, messages: [{ role: "user", content: [{ type: "text", text: "Salut" }] }] }) })).text();
  const types = [...streamed.matchAll(/^event: (\w+)/gm)].map((match) => match[1]);
  assert.deepEqual([types[0], types.at(-1)], ["message_start", "message_stop"]);
  assert.equal([...streamed.matchAll(/"text_delta","text":"([^"]*)"/g)].map((match) => match[1]).join(""), "Bonjour Orbit");
  assert.match(streamed, /"stop_reason":"end_turn"/);
  const anthropicError = await (await fetch(`${env.base}/v1/messages`, { method: "POST", headers: { "x-api-key": "bad", "content-type": "application/json" }, body: "{}" })).json();
  assert.equal(anthropicError.type, "error");
  assert.equal(anthropicError.error.type, "authentication_error");
});

test("management API: own keys and usage for everyone, providers and rules for admins only", async (t) => {
  const env = await setup();
  t.after(env.close);
  const as = (profile, method, url, body) => fetch(`${env.base}/api/gateway${url}`, { method, headers: { "x-test-profile": profile, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const created = await (await as("lea", "POST", "/keys", { name: "Continue", days: 30 })).json();
  assert.match(created.key, /^ny_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/);
  const listed = await (await as("lea", "GET", "/keys")).json();
  assert.ok(listed.keys.every((key) => !key.key && !key.hash));
  assert.equal(listed.keys.length, 2);
  assert.equal((await as("boss", "GET", "/keys")).status, 200);
  assert.equal((await as("lea", "GET", "/admin/overview")).status, 403);
  assert.equal((await as("lea", "PUT", "/admin/policy", { enabled: false })).status, 403);
  assert.equal((await as("lea", "DELETE", `/keys/${(await env.gateway.keys.list("boss"))[0].id}`)).status, 404, "cannot revoke someone else's key");
  await env.call(env.userKey, "POST", "/v1/chat/completions", { model: "atlas-7b", messages: [{ role: "user", content: "x" }] });
  await env.call(env.adminKey, "POST", "/v1/chat/completions", { model: "atlas-7b", messages: [{ role: "user", content: "x" }] });
  const mine = await (await as("lea", "GET", "/usage?days=1")).json();
  assert.equal(mine.totals.requests, 1);
  assert.ok(mine.totals.cost > 0, "API-equivalent cost estimated for a model with no known price");
  assert.equal(mine.totals.estimated, true);
  assert.equal(mine.byKey[0].label, "OpenCode portable");
  const all = await (await as("boss", "GET", "/admin/usage?days=1")).json();
  assert.equal(all.totals.requests, 2);
  assert.deepEqual(all.byProfile.map((row) => row.label).sort(), ["Atlas", "Orbit"]);
  const status = await (await as("lea", "GET", "/status")).json();
  assert.equal(status.tokensToday, 14);
  assert.equal(status.admin, false);

  const providerId = env.gateway.providers.list()[0].id;
  await env.gateway.providers.update(providerId, { models: [] });
  const imported = await (await as("boss", "POST", `/admin/providers/${providerId}/import`)).json();
  assert.deepEqual(imported.models.map((model) => model.id), ["atlas-7b", "broken", "orbit-embed", "slow"]);
  assert.equal((await as("boss", "DELETE", `/admin/keys/${(await env.gateway.keys.list("lea"))[0].id}`)).status, 204);
  await env.gateway.policy.set({ ...env.gateway.policy.get(), enabled: false });
  const off = await env.call(env.userKey, "GET", "/v1/models");
  assert.equal(off.status, 503);
  assert.equal((await off.json()).error.code, "gateway_disabled");
});

test("the instance's own Ollama appears as a virtual provider only while the engine is enabled", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-gateway-instance-"));
  const upstream = fakeUpstream();
  const upstreamServer = await listen(upstream.app);
  const root = `http://127.0.0.1:${upstreamServer.address().port}`;
  let on = true;
  const requests = [];
  const ollama = {
    config: () => ({ baseUrl: root, hasKey: true }),
    listModels: async () => [{ name: "atlas-7b" }, { name: "orbit-embed" }],
    request: (apiPath, init) => { requests.push({ apiPath, aborted: () => init.signal?.aborted }); return fetch(`${root}${apiPath}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${UPSTREAM_KEY}` } }); },
  };
  const profiles = { get: () => ({ name: "Atlas" }), isActive: () => true, isAdmin: () => true, list: () => [] };
  const gateway = await createGateway({ dataDir: dir, profiles, ollama, engineEnabled: (id) => (id === "ollama" ? on : true) });
  await gateway.policy.set({ enabled: true });
  const app = express();
  app.use("/v1", gateway.relay);
  const server = await listen(app);
  t.after(() => { server.close(); upstreamServer.close(); server.closeAllConnections?.(); upstreamServer.closeAllConnections?.(); });
  const key = (await gateway.keys.create("boss", { name: "Continue" })).key;
  const base = `http://127.0.0.1:${server.address().port}`;
  const models = await (await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${key}` } })).json();
  assert.deepEqual(models.data.map((model) => [model.id, model.owned_by]), [["atlas-7b", "Noyau's Ollama"], ["orbit-embed", "Noyau's Ollama"]]);
  const reply = await (await fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model: "atlas-7b", messages: [{ role: "user", content: "x" }] }) })).json();
  assert.equal(reply.choices[0].message.content, "Bonjour Atlas");
  assert.equal(requests.at(-1).apiPath, "/v1/chat/completions");
  assert.equal(gateway.providers.list()[0].hasApiKey, false);
  on = false;
  assert.equal((await (await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${key}` } })).json()).data.length, 0);
});

test("provider saved without \"Test\": its models are imported and /v1 serves them", async (t) => {
  const env = await setup();
  t.after(env.close);
  const root = env.gateway.providers.list().find((provider) => provider.name === "Atlas local").baseUrl;
  const created = await env.gateway.providers.create({ name: "Orbit sans test", kind: "openai", baseUrl: root, apiKey: UPSTREAM_KEY, prefix: "orbit" });
  assert.deepEqual(created.models.map((model) => model.id).sort(), ["atlas-7b", "broken", "orbit-embed", "slow"]);
  const listed = await (await env.call(env.adminKey, "GET", "/v1/models")).json();
  assert.ok(listed.data.some((model) => model.id === "orbit/atlas-7b"));
  const offline = await env.gateway.providers.create({ name: "Hors ligne", kind: "openai", baseUrl: "http://127.0.0.1:9/v1" });
  assert.deepEqual(offline.models, []);
});
