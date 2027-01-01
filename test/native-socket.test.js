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

test("an iOS terminal keeps the native socket for a pinned or built-in server, and finds the WebView for the others", () => {
  const route = (host, device) => usesNativeSocket(`wss://${host}/ws/terminal/a1?ticket=x`, { platform: "ios", iosCarriesAppSockets: false, pinned: false, ...device });
  const lan = "192.168.1.5:4243", open = "tunnel.example.org";
  // An older app does not say which server is built in: it is asked by trying, once.
  assert.equal(route(open, {}), true);
  assert.equal(route(open, { refused: true }), false);
  assert.equal(route(lan, { pinned: true, refused: true }), true, "a wrong key never falls back to another path");
  // A rebuilt app says it: no try is needed.
  const rebuilt = { iosCarriesAppSockets: true, bundledHome: "https://home.example.com/" };
  assert.equal(route(open, rebuilt), false);
  assert.equal(route("home.example.com", rebuilt), true);
  assert.equal(route(lan, { ...rebuilt, pinned: true }), true);
  assert.equal(route(open, { iosCarriesAppSockets: true, bundledHome: "" }), false, "a store build has none");
  assert.equal(route(open, { iosCarriesAppSockets: true }), true, "not answered yet: tried like an older app");
});
