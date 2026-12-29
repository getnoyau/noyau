// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { startSessionUpdates } from "./session-updates.js";

class Socket {
  listeners = {}; closed = false;
  addEventListener(name, fn) { this.listeners[name] = fn; }
  emit(name, data) { this.listeners[name]?.(data); }
  close() { this.closed = true; this.emit("close"); }
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("updates on notifications and falls back immediately when the socket closes", async () => {
  const socket = new Socket(); const intervals = new Map(), retries = new Map(); let id = 0, calls = 0;
  const stop = startSessionUpdates({ refresh: () => { calls++; }, open: async () => socket,
    interval: (fn, ms) => { intervals.set(++id, { fn, ms }); return id; }, cancelInterval: (i) => intervals.delete(i),
    timeout: (fn, ms) => { retries.set(++id, { fn, ms }); return id; }, cancelTimeout: (i) => retries.delete(i), delay: () => 1000 });
  await tick(); assert.equal(calls, 1); assert.equal([...intervals.values()][0].ms, 5000);
  socket.emit("message", { data: '{"type":"ready"}' }); assert.equal(calls, 2); assert.equal([...intervals.values()][0].ms, 60_000);
  for (let index = 0; index < 5; index += 1) socket.emit("message", { data: '{"type":"changed"}' });
  assert.equal(calls, 2, "changes wait for the coalescing window");
  const [[pendingId, coalesce]] = [...retries]; assert.equal(coalesce.ms, 300); retries.delete(pendingId); coalesce.fn();
  assert.equal(calls, 3, "a burst of five changes is one refresh");
  socket.close(); assert.equal(calls, 4); assert.equal([...intervals.values()][0].ms, 5000); assert.equal(retries.size, 1);
  stop(); assert.equal(intervals.size, 0); assert.equal(retries.size, 0);
});

test("keeps polling and retries when the socket cannot open", async () => {
  const intervals = []; const retries = []; let calls = 0;
  const stop = startSessionUpdates({ refresh: () => { calls++; }, open: async () => { throw new Error("offline"); },
    interval: (_fn, ms) => { intervals.push(ms); return 1; }, cancelInterval: () => {},
    timeout: (_fn, ms) => { retries.push(ms); return 2; }, cancelTimeout: () => {}, delay: () => 1000 });
  await tick(); assert.equal(calls, 1); assert.deepEqual(intervals, [5000]); assert.deepEqual(retries, [1000]); stop();
});

test("a hung poll is not stacked, a change during a read is read once more", async () => {
  const socket = new Socket(); let poll = null; const reads = [];
  const stop = startSessionUpdates({ refresh: () => new Promise((resolve) => reads.push(resolve)), open: async () => socket, interval: (fn) => { poll = fn; return 1; }, cancelInterval: () => {}, timeout: () => 1, cancelTimeout: () => {} });
  await tick(); for (let index = 0; index < 20; index += 1) poll();
  assert.equal(reads.length, 1);
  socket.emit("message", { data: '{"type":"ready"}' }); assert.equal(reads.length, 1);
  reads[0](); await tick(); assert.equal(reads.length, 2, "the news is read after the running read");
  reads[1](); await tick(); assert.equal(reads.length, 2);
  stop();
});

test("a dead socket and a hung handshake are both replaced by one new socket", async () => {
  const sockets = []; const timers = []; let dead = null; let backs = 0;
  const stop = startSessionUpdates({ onBack: () => { backs += 1; }, refresh: () => {}, open: async () => { const socket = new Socket(); socket.readyState = 0; sockets.push(socket); return socket; }, heartbeat: ({ onDead }) => { dead = onDead; return { stop() {}, heard: () => false, check() {} }; }, interval: () => 1, cancelInterval: () => {}, timeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, cancelTimeout: () => {}, delay: () => 1000 });
  await tick();
  assert.equal(timers[0].ms, 5000); timers[0].fn();
  assert.equal(sockets[0].closed, true, "hung handshake given up");
  timers.at(-1).fn(); await tick(); assert.equal(sockets.length, 2);
  sockets[1].readyState = 1; sockets[1].emit("open"); dead(); await tick();
  assert.equal(sockets[1].closed, true); assert.equal(sockets.length, 3);
  stop.reconnectNow(); await tick();
  assert.equal(sockets.length, 4); assert.equal(sockets.filter((socket) => !socket.closed).length, 1, "never two sockets");
  for (let index = 0; index < 2; index += 1) sockets[3].emit("message", { data: '{"type":"ready"}' });
  assert.equal(backs, 1, "the return is announced once");
  stop();
});

test("a socket closed because the device was signed out is not opened again", async (t) => {
  const heard = [];
  const view = new EventTarget();
  view.addEventListener("noyau:signed-out", (event) => heard.push(event.detail));
  globalThis.window = view;
  t.after(() => { delete globalThis.window; });
  const socket = new Socket(); const retries = [];
  const stop = startSessionUpdates({ refresh: () => {}, open: async () => socket, interval: () => 1, cancelInterval: () => {}, timeout: (_fn, ms) => { retries.push(ms); return 2; }, cancelTimeout: () => {}, delay: () => 1000 });
  await tick(); retries.length = 0;
  socket.emit("close", { code: 4401 });
  assert.deepEqual(heard, ["socket"]);
  assert.deepEqual(retries, []);
  stop();
});
