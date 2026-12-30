// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end proof: a fake relay records every byte of the tunnel; markers in requests, responses, cookies, tokens, paths and
// WebSocket messages must never appear in it when the app uses the encrypted channel, while a plain relayed request does show them.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { WebSocketServer } from "ws";
import { NoyauHome } from "../apps/server/noyau-home.js";
import { relayedRequestMiddleware, transportOf } from "../apps/server/noyau-home-routes.js";
import { CookieJar, E2eClient } from "../packages/shared/noyau-home-e2e-channel.js";
import { FRAME } from "../packages/shared/noyau-home-protocol.js";
import { startRelay } from "./support/fake-relay.js";

const secret = (label) => `${label}-${crypto.randomBytes(6).toString("hex")}`;
// What the server saw of requests their visitor gave up: [url, relayed, address, protocol, tunnel secret].
const handled = [];
const MARK = { request: secret("REQUEST-SECRET"), response: secret("RESPONSE-SECRET"), cookie: secret("COOKIE-SECRET"), token: secret("TOKEN-SECRET"), path: secret("PATH-SECRET"), wsUp: secret("WS-UP-SECRET"), wsDown: secret("WS-DOWN-SECRET"), wsBinary: secret("WS-BINARY-SECRET"), big: secret("BIG-SECRET"), plain: secret("PLAIN-MARKER") };
const BIG_SIZE = 3 * 1024 * 1024 + 123;
const PUBLIC_HOST = "box.home.localhost";

let dir; let home; let app; let relay; let localSockets;
const recorded = [];
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const waitFor = async (check, label) => { for (let index = 0; index < 400; index++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 10)); } throw new Error(`timeout: ${label}`); };

// Local Noyau stand-in: the relay middleware, echo routes, a large download and an echo WebSocket.
function startApp() {
  const middleware = relayedRequestMiddleware(home);
  const server = http.createServer((request, response) => {
    middleware(request, response, () => {
      if (request.url.startsWith("/api/aborted")) handled.push([request.url, request.noyauHome === true, request.ip, request.protocol, request.headers["x-noyau-home-relay"]]);
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const url = new URL(request.url, "http://x");
        if (url.pathname === "/api/plain") { response.setHeader("content-type", "text/plain"); response.end(MARK.plain); return; }
        if (url.pathname === "/api/big") { response.setHeader("content-type", "application/octet-stream"); response.end(Buffer.alloc(BIG_SIZE, `${MARK.big}|`)); return; }
        if (url.pathname !== `/api/${MARK.path}`) { response.statusCode = 404; response.end(); return; }
        response.setHeader("content-type", "application/json");
        response.setHeader("set-cookie", `sid=${MARK.cookie}; Path=/; HttpOnly; Secure; SameSite=Lax`);
        response.end(JSON.stringify({ marker: MARK.response, body: Buffer.concat(chunks).toString(), transport: transportOf(request), relayed: request.noyauHome === true, ip: request.ip, host: request.headers.host, cookie: request.headers.cookie || "", authorization: request.headers.authorization || "", query: url.search }));
      });
    });
  });
  localSockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (request.url.startsWith("/ws/aborted")) { handled.push([request.url, home.isRelayed(request), "198.51.100.7", "https", request.headers["x-noyau-home-relay"]]); socket.destroy(); return; }
    if (!home.isRelayed(request) || request.headers["x-noyau-home-e2e"] !== "1" || request.headers.origin !== "capacitor://localhost") { socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
    localSockets.handleUpgrade(request, socket, head, (websocket) => {
      websocket.send(MARK.wsDown);
      websocket.on("message", (data, isBinary) => websocket.send(isBinary ? Buffer.concat([Buffer.from("echo:"), data]) : `echo:${data}`, { binary: isBinary }));
    });
  });
  return server;
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-e2e-"));
  relay = startRelay({ publicHost: PUBLIC_HOST, recorded });
  const relayPort = await listen(relay.server);
  home = new NoyauHome({ dataDir: dir, relayUrl: `http://127.0.0.1:${relayPort}`, localPort: 1, log: { warn() {} } });
  await home.load();
  app = startApp();
  home.localPort = await listen(app);
  Object.assign(home.state, { instanceId: "ins_abcdefghijklmnopqrst", enabled: true, url: `https://${PUBLIC_HOST}` });
  home.connect();
  await waitFor(() => home.status().phase === "online", "tunnel online");
});
after(async () => {
  home?.close();
  localSockets?.close();
  await new Promise((resolve) => app.close(resolve));
  relay.server.closeAllConnections?.(); await new Promise((resolve) => relay.server.close(resolve));
  await fs.rm(dir, { recursive: true, force: true });
});

function newClient(pins = { value: "", get() { return this.value; }, set(value) { this.value = value; } }) {
  const states = [];
  const jar = new CookieJar();
  const client = new E2eClient({ origin: `https://${PUBLIC_HOST}`, WebSocketImpl: relay.state.WebSocket, pins, jar, appOrigin: "capacitor://localhost", decorate: (headers) => [...headers, ["authorization", `Bearer ${MARK.token}`]], onState: (state) => states.push(state) });
  return { client, pins, jar, states };
}
const nextMessage = (socket) => new Promise((resolve) => socket.addEventListener("message", (event) => resolve(event.data), { once: true }));

test("control relay: a browser request relayed in clear is readable", async () => {
  const text = await relay.state.plainRequest("/api/plain");
  assert.equal(text, MARK.plain);
  assert.ok(Buffer.concat(recorded).includes(MARK.plain), "the recorder sees plain relayed traffic");
});

test("encrypted channel: requests, cookies, big download and WebSocket end to end, nothing readable by the relay", async () => {
  const before = recorded.length;
  const { client, pins, jar, states } = newClient();
  const first = await client.fetch(`https://${PUBLIC_HOST}/api/${MARK.path}?q=1`, { method: "POST", headers: { "content-type": "text/plain", "x-noyau-home-e2e": "forged" }, body: MARK.request });
  assert.equal(first.status, 200);
  const data = await first.json();
  assert.equal(data.marker, MARK.response);
  assert.equal(data.body, MARK.request);
  assert.equal(data.transport, "e2e");
  assert.equal(data.relayed, true);
  assert.equal(data.ip, "198.51.100.7");
  assert.equal(data.host, PUBLIC_HOST);
  assert.equal(data.authorization, `Bearer ${MARK.token}`);
  assert.equal(data.query, "?q=1");
  assert.equal(first.headers.get("set-cookie"), null, "cookies stay in the channel's jar");
  assert.equal(jar.header("/"), `sid=${MARK.cookie}`);
  assert.equal(pins.value, home.status().publicKey, "first use pins the instance identity");
  assert.equal(states.at(-1).status, "e2e");

  const second = await (await client.fetch(`/api/${MARK.path}`)).json();
  assert.equal(second.cookie, `sid=${MARK.cookie}`);

  const big = await client.fetch("/api/big");
  const bytes = new Uint8Array(await big.arrayBuffer());
  assert.equal(bytes.byteLength, BIG_SIZE);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, MARK.big.length)), MARK.big);

  const missing = await client.fetch("/api/nothing");
  assert.equal(missing.status, 404);

  const socket = client.openSocket(`wss://${PUBLIC_HOST}/ws/echo?ticket=${MARK.path}`);
  socket.binaryType = "arraybuffer";
  const greeting = nextMessage(socket);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("close", reject, { once: true }); });
  assert.equal(await greeting, MARK.wsDown);
  let reply = nextMessage(socket); socket.send(MARK.wsUp);
  assert.equal(await reply, `echo:${MARK.wsUp}`);
  reply = nextMessage(socket); socket.send(new TextEncoder().encode(MARK.wsBinary));
  assert.equal(new TextDecoder().decode(await reply), `echo:${MARK.wsBinary}`);
  const closed = new Promise((resolve) => socket.addEventListener("close", resolve, { once: true }));
  socket.close(1000); await closed;
  assert.equal(socket.readyState, 3);

  const seen = Buffer.concat(recorded.slice(before));
  assert.ok(seen.byteLength > BIG_SIZE, "the large download did cross the relay");
  for (const [name, value] of Object.entries(MARK)) {
    if (name === "plain") continue;
    assert.equal(seen.includes(value), false, `${name} marker leaked to the relay`);
    assert.equal(seen.includes(Buffer.from(value).toString("base64").slice(0, 16)), false, `${name} marker leaked in base64`);
  }
  for (const word of ["/api/", "sid=", "Bearer", "/ws/echo", "set-cookie", "application/json"]) assert.equal(seen.includes(word), false, `${word} leaked to the relay`);
  client.close();
});

test("encrypted channel: different pinned key refused, no request goes out", async () => {
  const before = recorded.length;
  const { client, states } = newClient({ get: () => "A".repeat(43), set() { throw new Error("must not re-pin"); } });
  await assert.rejects(client.fetch(`/api/${MARK.path}`, { method: "POST", body: MARK.request }), (error) => error.code === "key-mismatch");
  assert.equal(states.at(-1).code, "key-mismatch");
  assert.equal(Buffer.concat(recorded.slice(before)).includes(MARK.request), false);
});

test("encrypted channel: a record tampered by the relay closes the channel", async () => {
  const { client } = newClient();
  await (await client.fetch("/api/plain")).text();
  relay.state.tamper = true;
  await assert.rejects(client.fetch(`/api/${MARK.path}`));
  await waitFor(() => !client.current, "channel dropped");
  // A fresh channel works again afterwards.
  assert.equal(await (await client.fetch("/api/plain")).text(), MARK.plain);
  client.close();
});

test("a request its visitor aborts keeps the tunnel's mark: new connection, kept connection, WebSocket, encrypted channel", async () => {
  const { state } = relay;
  const head = (url) => ({ method: "POST", path: url, headers: [["content-type", "text/plain"]], ip: "198.51.100.7", host: PUBLIC_HOST });
  // From at once to a few milliseconds later: depending on the machine, only some of them reach the server.
  const later = (round, work) => (round % 6 < 2 ? setImmediate(work) : setTimeout(work, round % 6));
  const abort = (url, round) => { const id = state.next++; state.send(FRAME.REQ_HEAD, id, head(url)); state.send(FRAME.REQ_BODY, id, new TextEncoder().encode("guess")); state.send(FRAME.REQ_END, id); later(round, () => state.send(FRAME.RESET, id)); };
  for (let round = 0; round < 60; round += 1) {
    if (round % 2) await state.plainRequest("/api/plain"); // leaves a connection open for the next one
    abort(`/api/aborted/plain-${round}`, round);
    const socket = state.next++;
    state.send(FRAME.WS_OPEN, socket, { path: `/ws/aborted/${round}`, headers: [], ip: "198.51.100.7", host: PUBLIC_HOST });
    later(round, () => state.send(FRAME.RESET, socket));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const { client } = newClient();
  for (let round = 0; round < 60; round += 1) {
    const controller = new AbortController();
    const asked = client.fetch(`/api/aborted/channel-${round}`, { method: "POST", body: "guess", signal: controller.signal }).then((response) => response.text()).catch(() => {});
    setTimeout(() => controller.abort(), round % 4);
    await asked;
  }
  // The connection closes before the server reads: the case that lost the mark.
  for (let round = 0; round < 60; round += 1) await new Promise((resolve) => {
    const request = http.request({ host: "127.0.0.1", port: home.localPort, method: "POST", path: `/api/aborted/closed-${round}`, headers: home.localHeaders(head("/")), agent: home.tunnelAgent });
    request.on("error", () => {}); request.on("close", resolve);
    request.end("guess", () => (round % 6 < 2 ? request.destroy() : later(round, () => request.destroy())));
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  client.close();
  for (const kind of ["plain", "channel", "closed"]) assert.ok(handled.some(([url]) => url.includes(kind)), `${kind}: some aborted requests reach the server`);
  assert.deepEqual(handled.filter(([, isRelayed, ip, protocol]) => !isRelayed || ip !== "198.51.100.7" || protocol !== "https"), []);
  assert.deepEqual(handled.filter(([, , , , mark]) => mark !== undefined), [], "the secret stops before the routes");
});

test("middleware: the e2e header is only recognized on a relayed request", async () => {
  const middleware = relayedRequestMiddleware(home);
  const forged = { headers: { "x-noyau-home-e2e": "1" }, socket: { remoteAddress: "127.0.0.1" } };
  middleware(forged, null, () => {});
  assert.equal(forged.noyauHomeE2e, undefined); assert.equal(forged.headers["x-noyau-home-e2e"], undefined);
  assert.equal(transportOf(forged), "direct");
  home.tunnelPorts.add(50_000);
  const relayed = { headers: {}, socket: { remoteAddress: "127.0.0.1", remotePort: 50_000 } };
  middleware(relayed, null, () => {});
  assert.equal(transportOf(relayed), "relay");
});
