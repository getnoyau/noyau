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
