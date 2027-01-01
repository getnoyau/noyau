// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createPinnedSocket, usesNativeSocket } from "../apps/web/src/native-socket.js";
const states = { CONNECTING: 0, OPEN: 1, CLOSED: 3 };
test("pinned terminal socket delivers only its own events and sends text", async () => {
  let emit, removed = 0; const sent = [];
  const plugin = { addListener: async (_, cb) => { emit = cb; return { remove() { removed++; } }; }, connect: async () => {}, send: async (v) => sent.push(v), close: async () => {} };
  const socket = createPinnedSocket("wss://home.example/ws/terminal/agent", { plugin, id: "a", states });
  await new Promise(setImmediate); assert.equal(socket.readyState, 0);
  let messages = []; socket.addEventListener("message", event => messages.push(event.data));
  emit({ id: "other", type: "open" }); assert.equal(socket.readyState, 0);
  emit({ id: "a", type: "open" }); assert.equal(socket.readyState, 1);
  socket.send("hello"); emit({ id: "a", type: "message", data: "world" });
  assert.deepEqual(sent, [{ id: "a", data: "hello" }]); assert.deepEqual(messages, ["world"]);
  emit({ id: "a", type: "close" }); assert.equal(socket.readyState, 3); assert.equal(removed, 1);
});
test("failed connection closes and releases listener", async () => {
  let removed = false; const plugin = { addListener: async () => ({ remove() { removed = true; } }), connect: async () => { throw Error("no"); }, close: async () => {}, send: async () => {} };
  const socket = createPinnedSocket("wss://home.example/ws/terminal/agent", { plugin, id: "a", states });
  await new Promise(setImmediate); assert.equal(socket.readyState, 3); assert.equal(removed, true);
});
test("audio goes through the bridge as base64, and a refused connection is an error before it is a close", async () => {
  let emit; const sent = []; const seen = [];
  const plugin = { addListener: async (_, cb) => { emit = cb; return { remove() {} }; }, connect: async () => {}, send: async (value) => sent.push(value), close: async () => {} };
  const socket = createPinnedSocket("wss://home.example/ws/voice", { plugin, id: "a", states });
  for (const type of ["error", "close"]) socket.addEventListener(type, () => seen.push(type));
  await new Promise(setImmediate); emit({ id: "a", type: "open" });
  socket.send(new Uint8Array([0, 255, 16]).buffer);
  assert.deepEqual(sent, [{ id: "a", data: "AP8Q", binary: true }]);
  emit({ id: "a", type: "close" });
  assert.deepEqual(seen, ["error", "close"]);
});

test("an iOS app sends more than terminals through its socket only when it says it can", () => {
  const route = (path, device) => usesNativeSocket(`wss://192.168.1.5:4243${path}`, { hasAndroidSocket: false, iosCarriesAppSockets: false, pinned: true, ...device });
  for (const path of ["/ws/voice", "/ws/session-changes"]) {
    assert.equal(route(path, { platform: "ios" }), false, path);
    assert.equal(route(path, { platform: "ios", iosCarriesAppSockets: true }), true, path);
    assert.equal(route(path, { platform: "android", hasAndroidSocket: true }), true, path);
    assert.equal(route(path, { platform: "android", hasAndroidSocket: true, pinned: false }), false, path);
    assert.equal(route(path, { platform: "android" }), false, path);
  }
  assert.equal(route("/ws/terminal/a1?ticket=x", { platform: "ios" }), true);
  assert.equal(route("/ws/terminal/a1", { platform: "web" }), false);
});
