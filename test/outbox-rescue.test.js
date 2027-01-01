// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { rescueOutbox } from "../apps/web/src/outbox-rescue.js";

const item = (extra = {}) => ({ raw: JSON.stringify({ type: "submit", submitId: "one", data: "hello" }), sentAt: 0, ...extra });
const lost = () => Object.assign(new Error("connection lost"), { status: 0 });

// A server that takes every message and loses its first answers; a recent one types a submitId once.
function setup({ once, failures = [lost()], items = [item()] }) {
  const box = { items }; const typed = []; const seen = new Set(); const calls = { post: 0, later: 0, released: 0 };
  const run = () => rescueOutbox(box, {
    typesOnce: async () => once,
    post: async (text, id) => {
      calls.post += 1;
      const failure = failures.shift();
      if (!(failure?.status >= 400) && !(once && seen.has(id))) { seen.add(id); typed.push(text); }
      if (failure) throw failure;
    },
    later: () => { calls.later += 1; }, changed: () => {}, release: () => { calls.released += 1; },
  });
  return { box, typed, calls, run };
}

test("an answer lost on an old server: one copy, and it is never sent again", async () => {
  const { box, typed, calls, run } = setup({ once: false });
  await run(); await run();
  assert.deepEqual([typed.length, calls.post, box.items.length], [1, 1, 0]);
});

test("the same on a recent server: sent again, typed once, and the queue empties", async () => {
  const { box, typed, calls, run } = setup({ once: true });
  await run(); assert.equal(box.items.length, 1);
  await run();
  assert.deepEqual([typed.length, calls.post, box.items.length], [1, 2, 0]);
});

test("a refused message goes again, and an old server's live link is held off meanwhile", async () => {
  const refused = Object.assign(new Error("no"), { status: 409 });
  const { box, typed, calls, run } = setup({ once: false, failures: [refused] });
  const first = run();
  await first;
  assert.deepEqual([box.items.length, box.items[0].isHeld, calls.released], [1, false, 1]);
  await run();
  assert.deepEqual([typed.length, calls.post, box.items.length], [1, 2, 0]);
});

test("nothing leaves while the server cannot be asked, nor twice to an old server", async () => {
  const unknown = setup({ once: null });
  await unknown.run();
  assert.deepEqual([unknown.calls.post, unknown.calls.later, unknown.box.items[0].isPosting], [0, 1, false]);
  const handed = setup({ once: false, items: [item({ sentAt: 5 })] });
  await handed.run();
  assert.deepEqual([handed.calls.post, handed.box.items.length], [0, 1]);
});
