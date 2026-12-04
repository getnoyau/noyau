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
import { NoyauHome, RELAY_HEADER } from "../apps/server/noyau-home.js";
import { relayedRequestMiddleware, transportOf } from "../apps/server/noyau-home-routes.js";
import { CookieJar, E2eClient } from "../packages/shared/noyau-home-e2e-channel.js";
import { FRAME, decodeFrame, encodeFrame, frameJson } from "../packages/shared/noyau-home-protocol.js";

const secret = (label) => `${label}-${crypto.randomBytes(6).toString("hex")}`;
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
    if (!home.isRelayed(request) || request.headers["x-noyau-home-e2e"] !== "1" || request.headers.origin !== "capacitor://localhost") { socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
    localSockets.handleUpgrade(request, socket, head, (websocket) => {
      websocket.send(MARK.wsDown);
      websocket.on("message", (data, isBinary) => websocket.send(isBinary ? Buffer.concat([Buffer.from("echo:"), data]) : `echo:${data}`, { binary: isBinary }));
    });
  });
  return server;
}

// Fake relay: accepts the instance tunnel, records every byte both ways, and plays the visitor side of WebSockets and requests.
function startRelay() {
  const state = { tunnel: null, next: 1, visitors: new Map(), plain: new Map(), tamper: false };
  const server = http.createServer((_request, response) => { response.statusCode = 404; response.end(); });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => wss.handleUpgrade(request, socket, head, (tunnel) => {
    state.tunnel = tunnel;
    tunnel.on("message", (data, isBinary) => {
      recorded.push(Buffer.from(data));
      if (!isBinary) { if (String(data) === "ping") tunnel.send("pong"); return; }
      const frame = decodeFrame(new Uint8Array(data));
      state.visitors.get(frame.stream)?.frame(frame);
      state.plain.get(frame.stream)?.(frame);
    });
    tunnel.send(JSON.stringify({ t: "hello", url: `https://${PUBLIC_HOST}`, push: {} }));
  }));
  state.send = (type, stream, payload) => {
    let bytes = encodeFrame(type, stream, payload);
    if (state.tamper && type === FRAME.WS_BINARY) { bytes = bytes.slice(); bytes[bytes.length - 1] ^= 0x01; state.tamper = false; }
    recorded.push(Buffer.from(bytes));
    state.tunnel.send(bytes);
  };
  // What a browser's WebSocket becomes once the relay forwards it: WS_OPEN, then WS_BINARY frames.
  state.WebSocket = class RelayedWebSocket extends EventTarget {
    constructor(url) {
      super();
      this.readyState = 0; this.binaryType = "blob"; this.id = state.next++;
      state.visitors.set(this.id, this);
      const target = new URL(url);
      queueMicrotask(() => state.send(FRAME.WS_OPEN, this.id, { path: `${target.pathname}${target.search}`, headers: [["user-agent", "test"]], ip: "198.51.100.7", host: PUBLIC_HOST }));
    }
    frame({ type, payload }) {
      if (type === FRAME.WS_ACCEPT) {
        if (frameJson(payload).status === 101) { this.readyState = 1; this.dispatchEvent(new Event("open")); } else this.end(1006);
      } else if (type === FRAME.WS_BINARY) this.dispatchEvent(new MessageEvent("message", { data: payload.slice().buffer }));
      else if (type === FRAME.WS_TEXT) this.dispatchEvent(new MessageEvent("message", { data: new TextDecoder().decode(payload) }));
      else if (type === FRAME.WS_CLOSE) this.end(frameJson(payload).code || 1000);
    }
    end(code) { if (this.readyState === 3) return; this.readyState = 3; state.visitors.delete(this.id); this.dispatchEvent(Object.assign(new Event("close"), { code })); }
    send(data) { state.send(FRAME.WS_BINARY, this.id, new Uint8Array(data)); }
    close(code = 1000) { if (this.readyState === 3) return; state.send(FRAME.WS_CLOSE, this.id, { code }); this.end(code); }
  };
  // A browser request through the relay, in clear: the baseline the recorder must catch.
  state.plainRequest = (pathname) => new Promise((resolve) => {
    const id = state.next++; const chunks = [];
    state.plain.set(id, ({ type, payload }) => {
      if (type === FRAME.RES_BODY) chunks.push(Buffer.from(payload));
      if (type === FRAME.RES_END) { state.plain.delete(id); resolve(Buffer.concat(chunks).toString()); }
    });
    state.send(FRAME.REQ_HEAD, id, { method: "GET", path: pathname, headers: [], ip: "198.51.100.7", host: PUBLIC_HOST });
    state.send(FRAME.REQ_END, id);
  });
  return { server, state };
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-e2e-"));
  relay = startRelay();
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

test("middleware: the e2e header is only recognized on a relayed request", async () => {
  const middleware = relayedRequestMiddleware(home);
  const forged = { headers: { "x-noyau-home-e2e": "1" }, socket: { remoteAddress: "127.0.0.1" } };
  middleware(forged, null, () => {});
  assert.equal(forged.noyauHomeE2e, undefined); assert.equal(forged.headers["x-noyau-home-e2e"], undefined);
  assert.equal(transportOf(forged), "direct");
  const relayed = { headers: { [RELAY_HEADER]: home.relaySecret }, socket: { remoteAddress: "127.0.0.1" } };
  middleware(relayed, null, () => {});
  assert.equal(transportOf(relayed), "relay");
});
