// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { CredentialBroker } from "./credential-broker.js";
import { onTeardown } from "./test-support/teardown.js";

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
