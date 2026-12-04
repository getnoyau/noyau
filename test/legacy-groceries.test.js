// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { flushLegacyGroceries } from "../apps/web/src/offline/legacy-groceries.js";

const memory = (entries = {}) => {
  const map = new Map(Object.entries(entries));
  return { getItem: (key) => map.has(key) ? map.get(key) : null, setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), map };
};
const saved = (pending, revision = 3) => JSON.stringify({ server: { revision, plan: [] }, pending, lastSyncAt: null });
const op = (id, type = "extra") => ({ id, type, payload: {} });

test("unsent edits of the former Courses page are replayed on the plugin, then the device copy goes", async () => {
  const storage = memory({ "noyau:groceries:srv:owner": saved([op("a"), op("b")]), "noyau:groceries-scan:srv:owner": "{}" });
  const calls = [];
  const send = async (body) => {
    calls.push(body);
    if (calls.length === 1) return { status: 409, body: { conflict: true, state: { revision: 9 } } }; // the list moved on meanwhile
    if (calls.length === 2) return { status: 422, body: { invalid: true, operationId: "a", state: { revision: 9 } } };
    return { status: 200, body: { accepted: body.operations.map((item) => item.id), state: { revision: 10 } } };
  };
  assert.deepEqual(await flushLegacyGroceries({ storageId: "srv:owner", send, storage }), { sent: 1, dropped: 1, done: true });
  assert.deepEqual(calls.map((call) => [call.baseRevision, call.operations.map((item) => item.id)]), [[3, ["a", "b"]], [9, ["a", "b"]], [9, ["b"]]]);
  assert.equal(storage.map.size, 0);
});

test("without the plugin or the network, the edits stay on the device", async () => {
  const storage = memory({ "noyau:groceries:srv:owner": saved([op("a")]) });
  assert.deepEqual(await flushLegacyGroceries({ storageId: "srv:owner", send: async () => ({ status: 403, body: { code: "plugin-disabled" } }), storage }), { sent: 0, dropped: 0, done: false, status: 403 });
  assert.equal(JSON.parse(storage.getItem("noyau:groceries:srv:owner")).pending.length, 1);
  await assert.rejects(flushLegacyGroceries({ storageId: "srv:owner", send: async () => { throw new Error("offline"); }, storage }));
  assert.equal(JSON.parse(storage.getItem("noyau:groceries:srv:owner")).pending.length, 1);
});

test("a copy with nothing left to send is dropped without a request; another account's copy is left alone", async () => {
  const storage = memory({ "noyau:groceries:srv:owner": saved([]), "noyau:groceries:srv:other": saved([op("x")]) });
  assert.deepEqual(await flushLegacyGroceries({ storageId: "srv:owner", send: async () => assert.fail("no request"), storage }), { sent: 0, dropped: 0, done: true });
  assert.equal(storage.getItem("noyau:groceries:srv:owner"), null);
  assert.ok(storage.getItem("noyau:groceries:srv:other"));
  assert.deepEqual(await flushLegacyGroceries({ storageId: "srv:none", send: async () => assert.fail("no request"), storage }), { sent: 0, dropped: 0, done: false });
});
