// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { BrokerKeyStore, CredentialBroker } from "./credential-broker.js";
import { onTeardown, removeTempDir } from "./test-support/teardown.js";

const KEY = `sk-ant-api03-${"a".repeat(40)}`;
const ROTATED = `sk-ant-api03-${"b".repeat(40)}`;

async function fakeUpstream(handler) {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => { seen.push({ method: request.method, url: request.url, headers: request.headers, body }); handler(request, response); });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

const ok = (request, response) => { response.writeHead(200, { "content-type": "application/json", "set-cookie": "s=1" }); response.end('{"ok":true}'); };

function send(base, { method = "POST", path: target = "/v1/messages?beta=true", headers = {}, body = "{}", onChunk } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(`${base}${target}`, { method, headers: { "content-type": "application/json", ...headers } }, (response) => {
      let text = "";
      response.on("data", (chunk) => { text += chunk; onChunk?.(String(chunk)); });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

async function setup(t, { handler = ok, ...options } = {}) {
  const upstream = await fakeUpstream(handler);
  let key = KEY;
  const broker = new CredentialBroker({ upstreams: { claude: upstream.url }, apiKey: async () => key, ...options });
  onTeardown(t, async () => { await broker.close(); await upstream.close(); });
  const member = await broker.issue({ profileId: "member-a", key: "agent-1" });
  return { broker, upstream, member, base: member.env.ANTHROPIC_BASE_URL, auth: { authorization: `Bearer ${member.token}` }, rotate: (next) => { key = next; } };
}

test("broker: the capability gives access to the model, the API key is injected and never reaches the member", async (t) => {
  const { upstream, member, base, auth } = await setup(t);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(member.env.ANTHROPIC_AUTH_TOKEN, member.token);
  assert.ok(!JSON.stringify(member).includes(KEY));
  const reply = await send(base, { headers: { ...auth, "anthropic-version": "2023-06-01" }, body: '{"model":"x"}' });
  assert.equal(reply.status, 200);
  assert.equal(reply.body, '{"ok":true}');
  assert.equal(reply.headers["set-cookie"], undefined);
  const [seen] = upstream.seen;
  assert.equal(seen.url, "/v1/messages?beta=true");
  assert.equal(seen.headers["x-api-key"], KEY);
  assert.equal(seen.headers.authorization, undefined);
  assert.equal(seen.headers["anthropic-version"], "2023-06-01");
  assert.equal(seen.body, '{"model":"x"}');
  assert.equal((await send(base, { path: "/v1/messages/count_tokens", headers: { "x-api-key": member.token } })).status, 200);
});

test("broker: capabilities per member and per agent, no cross access", async (t) => {
  const { broker, base, auth, member } = await setup(t);
  const other = await broker.issue({ profileId: "member-b", key: "agent-2" });
  assert.notEqual(other.token, member.token);
  assert.equal(broker.revoke({ profileId: "member-b" }), 1);
  assert.equal((await send(base, { headers: { authorization: `Bearer ${other.token}` } })).status, 401);
  assert.equal((await send(base, { headers: auth })).status, 200);
  const renewed = await broker.issue({ profileId: "member-a", key: "agent-1" });
  assert.equal((await send(base, { headers: auth })).status, 401, "a relaunch revokes the agent's previous capability");
  assert.equal((await send(base, { headers: { authorization: `Bearer ${renewed.token}` } })).status, 200);
  await assert.rejects(broker.issue({ key: "agent-3" }), /one member/);
  await assert.rejects(broker.issue({ engine: "codex", profileId: "member-a" }), /No broker/);
});

test("broker: invalid or malformed requests refused before the upstream", async (t) => {
  const { upstream, base, auth, member } = await setup(t);
  const refused = [
    [{ headers: {} }, 401],
    [{ headers: { authorization: `Bearer ${KEY}` } }, 401],
    [{ headers: { authorization: `Basic ${member.token}` } }, 401],
    [{ headers: { authorization: `Bearer nyb_${"x".repeat(43)}` } }, 401],
    [{ headers: auth, path: "/v1/models", method: "GET" }, 404],
    [{ headers: auth, path: "/v1/messages", method: "GET" }, 404],
    [{ headers: auth, path: "/v1/messages?beta=true&x=1" }, 404],
    [{ headers: auth, path: "/v1/%6dessages" }, 404],
    [{ headers: auth, path: "/v1/messages/../../api/oauth/profile" }, 404],
    [{ headers: auth, path: "/v1/organizations/keys" }, 404],
  ];
  for (const [request, status] of refused) assert.equal((await send(base, request)).status, status, JSON.stringify(request));
  assert.equal(upstream.seen.length, 0);
});

test("broker: member headers filtered, no injection of identifier or destination", async (t) => {
  const { upstream, base, auth } = await setup(t);
  await send(base, { headers: { ...auth, cookie: "c=1", "proxy-authorization": "Basic x", "x-forwarded-host": "evil.test", "x-api-key-extra": "k", "anthropic-beta": "oauth-2025-04-20, prompt-caching-2024-07-31", host: "evil.test" } });
  const [seen] = upstream.seen;
  for (const name of ["cookie", "proxy-authorization", "x-forwarded-host", "x-api-key-extra", "authorization"]) assert.equal(seen.headers[name], undefined, name);
  assert.equal(seen.headers["anthropic-beta"], "prompt-caching-2024-07-31");
  assert.match(seen.headers.host, /^127\.0\.0\.1:\d+$/);
  assert.equal(seen.headers["x-api-key"], KEY);
});

test("broker: an upstream redirect is neither followed nor relayed", async (t) => {
  const { upstream, base, auth } = await setup(t, { handler: (request, response) => { response.writeHead(307, { location: "http://evil.test/steal" }); response.end(); } });
  const reply = await send(base, { headers: auth });
  assert.equal(reply.status, 502);
  assert.equal(reply.headers.location, undefined);
  assert.equal(upstream.seen.length, 1);
});

test("broker: revocation, sharing cut, key removed and key rotation", async (t) => {
  let enabled = true;
  const { broker, upstream, base, auth, rotate } = await setup(t, { enabled: () => enabled });
  enabled = false;
  assert.equal((await send(base, { headers: auth })).status, 401);
  enabled = true;
  rotate(ROTATED);
  assert.equal((await send(base, { headers: auth })).status, 200);
  assert.equal(upstream.seen.at(-1).headers["x-api-key"], ROTATED);
  rotate(null);
  const missing = await send(base, { headers: auth });
  assert.equal(missing.status, 401);
  assert.match(missing.body, /No Console API key/);
  rotate(`${KEY}\r\nx-evil: 1`);
  assert.equal((await send(base, { headers: auth })).status, 401);
  assert.equal(upstream.seen.length, 1);
  rotate(KEY);
  assert.equal(broker.revoke({ all: true }), 1);
  assert.equal((await send(base, { headers: auth })).status, 401);
});

test("broker: streamed reply relayed as it arrives", async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { base, auth } = await setup(t, { handler: async (request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write("event: message_start\n\n");
    await gate;
    response.end("event: message_stop\n\n");
  } });
  const chunks = [];
  const reply = await send(base, { headers: auth, onChunk: (chunk) => { chunks.push(chunk); if (chunks.length === 1) release(); } });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers["content-type"], "text/event-stream");
  assert.equal(chunks[0], "event: message_start\n\n", "first event arrives before the upstream finishes");
  assert.equal(reply.body, "event: message_start\n\nevent: message_stop\n\n");
});

test("broker: size and concurrent request limits, unreachable upstream", async (t) => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const { base, auth } = await setup(t, { maxBody: 16, maxConcurrent: 1, handler: async (request, response) => { await hold; ok(request, response); } });
  assert.equal((await send(base, { headers: auth, body: "x".repeat(17) })).status, 413);
  const first = send(base, { headers: auth });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await send(base, { headers: auth })).status, 429);
  release();
  assert.equal((await first).status, 200);
  assert.equal((await send(base, { headers: auth })).status, 200, "the slot is freed after the response");

  const dead = new CredentialBroker({ upstreams: { claude: "http://127.0.0.1:9" }, apiKey: async () => KEY });
  onTeardown(t, () => dead.close());
  const grant = await dead.issue({ profileId: "member-a" });
  assert.equal((await send(grant.env.ANTHROPIC_BASE_URL, { headers: { authorization: `Bearer ${grant.token}` } })).status, 502);
});

test("broker keys: sealed at rest, only a hint is exposed", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-broker-keys-"));
  onTeardown(t, () => removeTempDir(dir));
  const store = new BrokerKeyStore(dir);
  await store.load();
  assert.deepEqual(store.status("claude"), { configured: false, hint: null });
  await assert.rejects(store.set("claude", "sk-proj-not-anthropic"), /Invalid Console API key/);
  await assert.rejects(store.set("claude", `${KEY}\nx`), /Invalid Console API key/);
  await assert.rejects(store.set("codex", KEY), /No broker/);
  await store.set("claude", ` ${KEY} `);
  assert.deepEqual(store.status("claude"), { configured: true, hint: KEY.slice(-4) });
  assert.ok(!(await fs.readFile(path.join(dir, "broker-keys.json"), "utf8")).includes(KEY));
  assert.equal(((await fs.stat(path.join(dir, "broker-keys.json"))).mode & 0o777), 0o600);
  const reloaded = new BrokerKeyStore(dir);
  await reloaded.load();
  assert.equal(reloaded.get("claude"), KEY);
  await reloaded.clear("claude");
  assert.equal(reloaded.get("claude"), null);
});

test("broker: port and capabilities restored after a Noyau restart, no secret on disk", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-broker-state-"));
  onTeardown(t, () => removeTempDir(dir));
  const upstream = await fakeUpstream(ok);
  onTeardown(t, () => upstream.close());
  const stateFile = path.join(dir, "grants.json");
  const options = { upstreams: { claude: upstream.url }, apiKey: async () => KEY, stateFile };
  const first = new CredentialBroker(options);
  const kept = await first.issue({ profileId: "member-a", key: "agent-1" });
  const dropped = await first.issue({ profileId: "member-a", key: "agent-2" });
  first.revoke({ key: "agent-2" });
  await first.saving;
  const saved = await fs.readFile(stateFile, "utf8");
  for (const secret of [KEY, kept.token, dropped.token]) assert.ok(!saved.includes(secret));
  assert.equal(((await fs.stat(stateFile)).mode & 0o777), 0o600);
  await first.close();

  const second = new CredentialBroker(options);
  onTeardown(t, () => second.close());
  await second.start();
  assert.equal(`http://127.0.0.1:${second.port}`, kept.env.ANTHROPIC_BASE_URL, "running agents keep their base URL");
  assert.equal((await send(kept.env.ANTHROPIC_BASE_URL, { headers: { authorization: `Bearer ${kept.token}` } })).status, 200);
  assert.equal((await send(kept.env.ANTHROPIC_BASE_URL, { headers: { authorization: `Bearer ${dropped.token}` } })).status, 401);
});
