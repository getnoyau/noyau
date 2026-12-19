// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { answerPings, guardSocket, pumpTerminalOutput, startHeartbeat } from "./websocket-guards.js";

function fakeSocket() {
  const socket = new EventEmitter();
  Object.assign(socket, { OPEN: 1, readyState: 1, bufferedAmount: 0, sent: [], callbacks: [], terminated: false, pings: 0 });
  socket.send = (data, callback) => { socket.sent.push(data); socket.bufferedAmount += data.length; socket.callbacks.push(callback); };
  socket.terminate = () => { socket.terminated = true; };
  socket.ping = () => { socket.pings += 1; };
  return socket;
}

test("an error on a guarded socket is not thrown", () => {
  const socket = guardSocket(fakeSocket(), "test");
  assert.doesNotThrow(() => socket.emit("error", new Error("Invalid opcode 3")));
});

test("terminal output pauses the pty for a slow client and resumes once drained", () => {
  const socket = fakeSocket();
  const terminal = { paused: 0, resumed: 0, pause() { this.paused += 1; }, resume() { this.resumed += 1; } };
  const push = pumpTerminalOutput(socket, terminal, { high: 100, low: 20 });
  push("x".repeat(40));
  assert.equal(terminal.paused, 0);
  push("x".repeat(80));
  assert.equal(terminal.paused, 1);
  push("x".repeat(10));
  assert.equal(terminal.paused, 1, "paused once, not per chunk");
  socket.bufferedAmount = 50; socket.callbacks[0]();
  assert.equal(terminal.resumed, 0);
  socket.bufferedAmount = 0; socket.callbacks[1]();
  assert.equal(terminal.resumed, 1);
  socket.readyState = 3;
  push("lost");
  assert.equal(socket.sent.length, 3);
});

test("heartbeat terminates only a socket that answered before and then went silent", async () => {
  const silentForever = fakeSocket();
  const vanished = fakeSocket();
  const server = { clients: new Set([silentForever, vanished]) };
  // Ticks driven by hand: a loaded machine must not change the outcome.
  let tick = null;
  const stop = startHeartbeat(server, { every: (fn) => { tick = fn; return 1; }, cancel: () => { tick = null; } });
  tick();
  vanished.emit("pong");
  tick();
  tick();
  stop();
  assert.equal(silentForever.terminated, false);
  assert.equal(vanished.terminated, true);
});

test("a page's ping is answered, anything else is ignored", () => {
  const socket = answerPings(fakeSocket());
  for (const raw of ['{"type":"ping"}', "not json", "null", '{"type":"other"}']) socket.emit("message", Buffer.from(raw));
  assert.deepEqual(socket.sent, ['{"type":"pong"}']);
});
