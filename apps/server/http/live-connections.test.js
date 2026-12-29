// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveConnections } from "./live-connections.js";

test("a check or a close that throws cuts its own connection and leaves the sweep running", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const closed = [];
  const fail = () => { throw new Error("broken"); };
  const live = new LiveConnections({ isAllowed: (request) => (request.broken ? fail() : request.allowed), intervalMs: 5 });
  live.add({ broken: true }, () => closed.push("check throws"));
  live.add({ allowed: true }, () => closed.push("visibility throws"), { isVisible: fail });
  live.add({ allowed: false }, fail);
  live.add({ allowed: false }, () => closed.push("revoked"));
  live.add({ allowed: true }, () => closed.push("kept"));
  // From the timer, where an exception would end the process.
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(closed, ["check throws", "visibility throws", "revoked"]);
  assert.equal(live.entries.size, 1);
  live.add({ broken: true }, () => closed.push("on revoke"));
  assert.doesNotThrow(() => live.sweep());
  assert.equal(closed.at(-1), "on revoke");
});
