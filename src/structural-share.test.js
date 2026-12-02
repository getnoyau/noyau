// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { shareStructure } from "./structural-share.js";

test("an identical poll keeps the previous array", () => {
  const previous = [{ id: "a", agentStatus: { state: "busy" } }, { id: "b", tags: ["x"] }];
  const next = JSON.parse(JSON.stringify(previous));
  assert.equal(shareStructure(previous, next), previous);
});

test("only the changed session gets a new object", () => {
  const previous = [{ id: "a", activityAt: 1, project: { name: "P" } }, { id: "b", activityAt: 1 }];
  const next = [{ id: "a", activityAt: 2, project: { name: "P" } }, { id: "b", activityAt: 1 }];
  const shared = shareStructure(previous, next);
  assert.notEqual(shared, previous);
  assert.notEqual(shared[0], previous[0]);
  assert.equal(shared[0].activityAt, 2);
  assert.equal(shared[0].project, previous[0].project);
  assert.equal(shared[1], previous[1]);
});

test("reordered, added and removed items keep the right identities", () => {
  const a = { id: "a", v: 1 }, b = { id: "b", v: 1 };
  const shared = shareStructure([a, b], [{ id: "b", v: 1 }, { id: "c", v: 1 }]);
  assert.deepEqual(shared, [{ id: "b", v: 1 }, { id: "c", v: 1 }]);
  assert.equal(shared[0], b);
  assert.equal(shareStructure([a, b], [{ id: "a", v: 1 }]).length, 1);
});

test("removed keys, type changes and nulls are not hidden", () => {
  assert.deepEqual(shareStructure({ a: 1, b: 2 }, { a: 1 }), { a: 1 });
  assert.deepEqual(shareStructure({ a: [1] }, { a: { 0: 1 } }), { a: { 0: 1 } });
  assert.equal(shareStructure({ a: 1 }, null), null);
  assert.deepEqual(shareStructure([1, 2], [1, 3]), [1, 3]);
});
