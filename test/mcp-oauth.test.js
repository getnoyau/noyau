// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { finishMcpSignIn, listeningPorts, listeningPortsFromProc, mcpSignInPending, parseCallbackUrl } from "../server/mcp-oauth.js";

test("repère une demande de connexion MCP dans le terminal, même coupée", () => {
  assert.equal(mcpSignInPending("Open:\nhttps://mcp.example/authorize?client_id=x&redirect_uri=http%3A%2F%2Flocal\nhost%3A49152%2Fcallback&state=s"), true);
  assert.equal(mcpSignInPending("https://x/authorize?redirect_uri=https%3A%2F%2Fexample.com"), false);
  assert.equal(mcpSignInPending(""), false);
});

test("n'accepte qu'une adresse de retour locale avec un code", () => {
  assert.equal(parseCallbackUrl("http://localhost:49152/callback?code=abc&state=s").port, 49152);
  assert.equal(parseCallbackUrl(" http://127.0.0.1:3118/cb?error=denied ").port, 3118);
  assert.throws(() => parseCallbackUrl("https://evil.example:4000/cb?code=a"), /locale/);
  assert.throws(() => parseCallbackUrl("http://localhost.evil.example:4000/cb?code=a"), /locale/);
  assert.throws(() => parseCallbackUrl("http://localhost/cb?code=a"), /Port/);
  assert.throws(() => parseCallbackUrl("http://localhost:22/cb?code=a"), /Port/);
  assert.throws(() => parseCallbackUrl("http://localhost:4000/cb"), /code/);
  assert.throws(() => parseCallbackUrl("pas une adresse"), /invalide/);
});

test("ports en écoute d'après /proc/net/tcp", () => {
  const table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"
    + "   0: 0100007F:C000 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1\n"
    + "   1: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 222 1\n"
    + "   2: 0100007F:1F90 0100007F:D000 01 00000000:00000000 00:00000000 00000000  1000        0 111 1\n";
  assert.deepEqual([...listeningPortsFromProc([table], new Set(["111"]))], [49152]);
});

test("rejoue l'adresse vers le CLI qui écoute, refuse un port étranger à l'agent", async () => {
  let received = null;
  const server = http.createServer((request, response) => { received = request.url; response.end("ok"); }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  try {
    // Le serveur de test appartient à ce processus : la lecture réelle de /proc doit trouver son port.
    if (process.platform === "linux") assert.ok((await listeningPorts([process.pid])).has(port));
    await assert.rejects(finishMcpSignIn(`http://localhost:${port}/callback?code=c1`, { pids: [1], ports: async () => new Set() }), /Aucune connexion en attente/);
    assert.deepEqual(await finishMcpSignIn(`http://localhost:${port}/callback?code=c1&state=s`, { pids: [process.pid], ports: async () => new Set([port]) }), { ok: true });
    assert.equal(received, "/callback?code=c1&state=s");
  } finally { server.close(); }
});
