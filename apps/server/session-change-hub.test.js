// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { SessionChangeHub } from "./session-change-hub.js";

class Socket extends EventEmitter {
  readyState = 1; messages = [];
  send(value) { this.messages.push(JSON.parse(value)); }
  close(code) { this.code = code; this.readyState = 3; this.emit("close"); }
  terminate() { this.close(); }
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("one profile-scoped poll detects changes without sending session data", async () => {
  const timers = new Map(); let count = 0; let snapshot = { sessions: [{ name: "private" }] };
  const hub = new SessionChangeHub({ read: async () => { count++; return snapshot; }, schedule: (fn) => { timers.set(fn, fn); return fn; }, cancel: (fn) => timers.delete(fn) });
  const a = new Socket(), b = new Socket(); hub.add("profile", a); hub.add("profile", b); await tick();
  assert.equal(count, 1); assert.deepEqual(a.messages, [{ type: "ready" }]); assert.deepEqual(b.messages, [{ type: "ready" }]);
  await [...timers.keys()][0](); await tick(); assert.equal(a.messages.length, 1);
  snapshot = { sessions: [{ name: "changed" }] }; await [...timers.keys()][0](); await tick();
  assert.deepEqual(a.messages.at(-1), { type: "changed" }); assert.deepEqual(b.messages.at(-1), { type: "changed" });
  a.close(); b.close(); assert.equal(hub.groups.size, 0); assert.equal(timers.size, 0);
});

test("failure or revoked profile closes sockets so clients fall back to polling", async () => {
  const hub = new SessionChangeHub({ read: async () => { throw new Error("offline"); }, schedule: () => 1, cancel: () => {} });
  const a = new Socket(); hub.add("a", a); await tick(); assert.equal(a.code, 1011);
  const revoked = new SessionChangeHub({ read: async () => ({}), active: () => false, schedule: () => 1, cancel: () => {} });
  const b = new Socket(); revoked.add("b", b); await tick(); assert.equal(b.code, 4403);
});

test("an update in one profile never notifies another profile", async () => {
  const values = { a: 1, b: 1 }, timers = [];
  const hub = new SessionChangeHub({ read: async (id) => values[id], schedule: (fn) => { timers.push(fn); return fn; }, cancel: () => {} });
  const a = new Socket(), b = new Socket(); hub.add("a", a); hub.add("b", b); await tick();
  values.a = 2; timers.forEach((fn) => fn()); await tick();
  assert.deepEqual(a.messages, [{ type: "ready" }, { type: "changed" }]);
  assert.deepEqual(b.messages, [{ type: "ready" }]);
  a.close(); b.close();
});
