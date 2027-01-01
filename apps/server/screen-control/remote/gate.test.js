// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { remoteScreenRoutes } from "../../routes/remote-screen.js";
import { remoteScreenSocket } from "./socket.js";

// The screen inside the page stays off until its owner, signed in by hand, turns it on.
async function serve(t) {
  const state = { isOn: false, stops: 0, issued: 0 };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    request.profile = { id: "owner" };
    request.rawSessionToken = request.headers["x-session"];
    request.agentSessionId = request.headers["x-agent"] || undefined;
    next();
  });
  app.use(remoteScreenRoutes({
    remoteScreen: { state: () => null, stop: async () => { state.stops += 1; } },
    tickets: { issue: () => `ticket-${(state.issued += 1)}` },
    identityCheck: { methods: () => ({ password: true }), confirm: async () => {}, passkeyOptions: async () => ({}) },
    isAvailable: () => true, primaryProfileId: "owner", isEnabled: () => state.isOn, setEnabled: async (isOn) => { state.isOn = isOn; },
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const call = async (method, path, { headers = {}, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, state };
}

test("while it is off no confirmation is taken, and only the signed-in owner turns it on", async (t) => {
  const { call, state } = await serve(t);
  assert.equal((await call("GET", "/api/remote-screen")).body.enabled, false);
  for (const path of ["/api/remote-screen/unlock", "/api/remote-screen/passkey-options"]) assert.equal((await call("POST", path, { headers: { "x-session": "s" }, body: {} })).status, 403, path);
  assert.equal(state.issued, 0);
  const turnOn = (headers) => call("PUT", "/api/remote-screen", { headers, body: { enabled: true } });
  for (const headers of [{}, { "x-session": "s", "x-agent": "a" }, { "x-session": "s", "x-noyau-caller": "script" }]) assert.equal((await turnOn(headers)).status, 403);
  assert.equal(state.isOn, false);
  assert.equal((await turnOn({ "x-session": "s" })).body.enabled, true);
  assert.equal((await call("POST", "/api/remote-screen/unlock", { body: {} })).body.ticket, "ticket-1");
  await call("PUT", "/api/remote-screen", { headers: { "x-session": "s" }, body: { enabled: false } });
  assert.equal(state.stops, 1, "turning it off ends a screen being watched");
});

test("the socket opens nothing while it is off, whatever ticket it brings", async () => {
  const sent = [];
  let closed = null;
  let onMessage = null;
  const websocket = { readyState: 1, send: (text) => sent.push(JSON.parse(text)), close: (code) => { closed = code; }, on: (_event, listener) => { onMessage = listener; }, once: () => {} };
  const refuse = async () => assert.fail("nothing may be used or opened");
  remoteScreenSocket({ remoteScreen: { open: refuse }, tickets: { use: () => assert.fail("no ticket is looked at") }, isEnabled: () => false })(websocket, { profileId: "owner" });
  await onMessage(Buffer.from(JSON.stringify({ t: "open", ticket: "ticket-1" })), false);
  assert.deepEqual([closed, sent[0].t], [4403, "ended"]);
});
