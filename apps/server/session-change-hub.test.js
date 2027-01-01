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

test("an update in one profile never notifies another profile", async () => {
  const values = { a: 1, b: 1 }, timers = [];
  const hub = new SessionChangeHub({ read: async (id) => values[id], schedule: (fn) => { timers.push(fn); return fn; }, cancel: () => {} });
  const a = new Socket(), b = new Socket(); hub.add("a", a); hub.add("b", b); await tick();
  values.a = 2; timers.forEach((fn) => fn()); await tick();
  assert.deepEqual(a.messages, [{ type: "ready" }, { type: "changed" }]);
  assert.deepEqual(b.messages, [{ type: "ready" }]);
  a.close(); b.close();
});
