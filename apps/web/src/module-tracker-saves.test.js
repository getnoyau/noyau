// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSaveQueue } from "./module-tracker-saves.js";

// A server whose answers are released by hand.
function manualServer() {
  const calls = [];
  const send = (id, values) => new Promise((resolve, reject) => calls.push({ id, values, ok: () => resolve({ id, ...values }), fail: () => reject(new Error("offline")) }));
  return { calls, send };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("saves: a late answer concerns its own item only", async () => {
  const { calls, send } = manualServer();
  const queue = createSaveQueue(send);
  const events = [];
  queue.subscribe((event) => events.push(event));
  queue.save("a", { script: "text of A" });
  queue.save("b", { script: "text of B" });
  calls[1].ok(); await tick();
  calls[0].ok(); await tick();
  assert.deepEqual(events, [{ id: "b", item: { id: "b", script: "text of B" } }, { id: "a", item: { id: "a", script: "text of A" } }]);
});

test("saves: two saves of one item go one after the other, and the newer text wins over the first answer", async () => {
  const { calls, send } = manualServer();
  const queue = createSaveQueue(send);
  queue.save("a", { script: "one" });
  queue.save("a", { script: "two" });
  queue.save("a", { script: "three", status: "Ready" });
  assert.equal(calls.length, 1);
  calls[0].ok(); await tick();
  assert.deepEqual(queue.pending("a"), { script: "three", status: "Ready" });
  assert.deepEqual(calls.map((call) => call.values), [{ script: "one" }, { script: "three", status: "Ready" }]);
  calls[1].ok(); await queue.settled(); await tick();
  assert.deepEqual(queue.pending("a"), {});
});

test("saves: refused text is kept and goes with a retry", async () => {
  const { calls, send } = manualServer();
  const queue = createSaveQueue(send, ({ script }) => (script === undefined ? {} : { script }));
  queue.save("a", { script: "typed", status: "Wrong" });
  calls[0].fail(); await tick();
  assert.deepEqual([queue.pending("a"), queue.failedIds()], [{ script: "typed" }, ["a"]]);
  queue.retry();
  assert.deepEqual(calls[1].values, { script: "typed" });
  calls[1].ok(); await tick();
  assert.deepEqual([queue.pending("a"), queue.failedIds()], [{}, []]);
});

test("saves: refused text goes with the next save of that item, never with another one", async () => {
  const { calls, send } = manualServer();
  const queue = createSaveQueue(send);
  queue.save("a", { script: "typed" });
  calls[0].fail(); await tick();
  queue.save("b", { name: "B" });
  queue.save("a", { status: "Ready" });
  assert.deepEqual(calls.slice(1).map(({ id, values }) => ({ id, values })), [{ id: "b", values: { name: "B" } }, { id: "a", values: { script: "typed", status: "Ready" } }]);
});

test("saves: nothing is sent or told for a deleted item", async () => {
  const { calls, send } = manualServer();
  const queue = createSaveQueue(send);
  const events = [];
  queue.subscribe((event) => events.push(event));
  queue.save("a", { script: "one" });
  queue.forget("a");
  calls[0].fail(); await tick();
  await queue.save("a", { script: "two" });
  assert.deepEqual([calls.length, events, queue.failedIds()], [1, [], []]);
});
