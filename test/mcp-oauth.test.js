// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { finishMcpSignIn, listeningPorts, parseCallbackUrl } from "../apps/server/mcp-oauth.js";

test("only accepts a local return address with a code", () => {
  assert.equal(parseCallbackUrl("http://localhost:49152/callback?code=abc&state=s").port, 49152);
  assert.equal(parseCallbackUrl(" http://127.0.0.1:3118/cb?error=denied ").port, 3118);
  assert.throws(() => parseCallbackUrl("https://evil.example:4000/cb?code=a"), /locale/);
  assert.throws(() => parseCallbackUrl("http://localhost.evil.example:4000/cb?code=a"), /locale/);
  assert.throws(() => parseCallbackUrl("http://localhost/cb?code=a"), /Invalid callback port/);
  assert.throws(() => parseCallbackUrl("http://localhost:22/cb?code=a"), /Invalid callback port/);
  assert.throws(() => parseCallbackUrl("http://localhost:4000/cb"), /code/);
  assert.throws(() => parseCallbackUrl("pas une adresse"), /Invalid URL/);
});

test("replays the address to the listening CLI, refuses a port foreign to the agent", async () => {
  let received = null;
  const server = http.createServer((request, response) => { received = request.url; response.end("ok"); }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  try {
    // The test server belongs to this process: reading the real /proc must find its port.
    if (process.platform === "linux") assert.ok((await listeningPorts([process.pid])).has(port));
    await assert.rejects(finishMcpSignIn(`http://localhost:${port}/callback?code=c1`, { pids: [1], ports: async () => new Set() }), /No connection is pending on this port/);
    assert.deepEqual(await finishMcpSignIn(`http://localhost:${port}/callback?code=c1&state=s`, { pids: [process.pid], ports: async () => new Set([port]) }), { ok: true });
    assert.equal(received, "/callback?code=c1&state=s");
  } finally { server.close(); }
});
