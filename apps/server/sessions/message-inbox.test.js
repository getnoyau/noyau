// SPDX-License-Identifier: AGPL-3.0-only
// Messages read from an inbox: none lost, none twice, in order, whole, and never in front of the person's.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { HOOK_TEXT_BUDGET, HOOK_MAX_CHARS, WAKE_LINE, hookContext, messageMark } from "./inbox-line.js";
import { MessageInbox } from "./message-inbox.js";
import { MessageOutbox } from "./message-outbox.js";
import { transcriptJoined } from "./transcript-joined.js";

const ID = "noyau-agent-reader";
const FROM = (name) => ({ sessionId: name, profileId: "p" });

async function box(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  const world = { state: "free", typed: [], entered: 0, isClear: true, proven: new Set(), failed: [], now: 1_000_000, on: true };
  const make = async () => {
    const outbox = await new MessageOutbox({ file: path.join(directory, "outbox.json"), incoming: async () => [], stateOf: async () => world.state, send: async () => assert.fail("a boxed message is never typed"), onFailed: (item, { reason }) => world.failed.push(reason), now: () => world.now }).load();
    const inbox = new MessageInbox({ outbox, type: async (id, line) => world.typed.push(line), enter: async () => { world.entered += 1; }, hasProof: async (id, messageId) => world.proven.has(messageId), isInputClear: async () => world.isClear, isEnabled: () => world.on, now: () => world.now });
    return { outbox, inbox };
  };
  const first = await make();
  t.after(async () => { await first.outbox.queue; await fs.rm(directory, { recursive: true, force: true }); });
  // Two passes: the one a post starts, then one that is awaited.
  const pass = async ({ outbox }) => { await new Promise((resolve) => { setImmediate(resolve); }); await outbox.tick(); await outbox.queue; };
  return { ...first, world, make, pass };
}
const texts = (taken) => taken.messages.map((message) => message.text);

test("one line wakes the agent, and everything waiting is read in order, from two senders", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "first", FROM("a"));
  await it.inbox.post(ID, "second", FROM("b"));
  await it.pass(it);
  await it.pass(it);
  assert.deepEqual(it.world.typed, [WAKE_LINE]);
  const taken = await it.inbox.take(ID, { by: "inbox" });
  assert.deepEqual([texts(taken), taken.left], [["first", "second"], 0]);
  assert.equal(it.outbox.items.length, 2, "not read before the reader says so");
  it.inbox.read(ID, taken.messages.map((message) => message.id));
  assert.equal(it.outbox.items.length, 0);
});

test("a stop order comes first", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "a report", FROM("a"));
  it.world.now += 1;
  await it.inbox.post(ID, "STOP, wait", FROM("b"), { isStop: true });
  assert.deepEqual(texts(await it.inbox.take(ID, { by: "inbox" })), ["STOP, wait", "a report"]);
});

test("a hook gets whole messages only; what does not fit waits and is never marked given", async (t) => {
  const it = await box(t);
  const long = "x".repeat(6000);
  await it.inbox.post(ID, long, FROM("a"));
  await it.inbox.post(ID, long, FROM("b"));
  await it.inbox.post(ID, "y".repeat(40_000), FROM("c"));
  const taken = await it.inbox.take(ID, { by: "hook", maxChars: HOOK_TEXT_BUDGET });
  assert.deepEqual([taken.messages.length, taken.left], [1, 2]);
  assert.ok(hookContext(taken).length <= HOOK_MAX_CHARS);
  assert.deepEqual(it.outbox.items.map((item) => Boolean(item.deliveredAtMs)), [true, false, false]);
  const rest = await it.inbox.take(ID, { by: "inbox" });
  assert.equal(rest.messages.at(-1).text.length, 40_000, "the command gives any length");
});

test("given by the hook, it is read only with the proof", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "hello", FROM("a"));
  const [message] = (await it.inbox.take(ID, { by: "hook" })).messages;
  await it.pass(it);
  assert.equal(it.outbox.items.length, 1);
  it.world.proven.add(message.id);
  await it.pass(it);
  assert.equal(it.outbox.items.length, 0);
});

test("given and never proven, it waits again once the agent rests, and its author hears after three times", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "hello", FROM("a"));
  for (let delivery = 1; delivery <= 3; delivery += 1) {
    assert.equal((await it.inbox.take(ID, { by: "hook" })).messages.length, 1, `delivery ${delivery}`);
    it.world.state = "working";
    it.world.now += 10 * 60_000;
    await it.pass(it);
    assert.ok(it.outbox.items[0].deliveredAtMs, "a long turn is not a lost message");
    it.world.state = "free";
    await it.pass(it);
  }
  assert.equal(it.world.failed.length, 1);
});

test("a restart between given and read loses nothing", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "kept", FROM("a"));
  await it.inbox.take(ID, { by: "inbox" });
  await it.outbox.queue;
  const again = await it.make();
  assert.deepEqual(texts(await again.inbox.take(ID, { by: "inbox" })), ["kept"]);
});

test("no line while the person's own message or unsent text waits", async (t) => {
  const it = await box(t);
  const own = it.outbox.add(ID, "my own words, to the agent");
  it.world.state = "busy";
  await it.inbox.post(ID, "from an agent", FROM("a"));
  await it.pass(it);
  it.outbox.remove(own);
  it.world.state = "draft";
  await it.pass(it);
  assert.deepEqual(it.world.typed, []);
  it.world.state = "free";
  await it.pass(it);
  assert.deepEqual(it.world.typed, [WAKE_LINE]);
});

test("one line at a time: again only when the agent rests and has had time, Enter if it is still in the input", async (t) => {
  const it = await box(t);
  it.world.state = "working";
  await it.inbox.post(ID, "hello", FROM("a"));
  await it.pass(it);
  it.world.now += 60 * 60_000;
  await it.pass(it);
  assert.equal(it.world.typed.length, 1, "it queues behind the turn, once");
  it.world.state = "typed";
  await it.pass(it);
  assert.deepEqual([it.world.typed.length, it.world.entered], [1, 1]);
  it.world.state = "free";
  await it.pass(it);
  assert.equal(it.world.typed.length, 2);
});

test("once its messages are taken, the next one gets its own line at once, even mid-turn", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "first", FROM("a"));
  await it.pass(it);
  await it.inbox.take(ID, { by: "hook" });
  it.world.state = "working";
  await it.inbox.post(ID, "second", FROM("a"));
  await it.pass(it);
  assert.equal(it.world.typed.length, 2);
});

test("what did not fit is called for as soon as the agent rests", async (t) => {
  const it = await box(t);
  for (const name of ["a", "b"]) await it.inbox.post(ID, name.repeat(6000), FROM(name));
  await it.pass(it);
  await it.inbox.take(ID, { by: "hook", maxChars: HOOK_TEXT_BUDGET });
  it.world.state = "working";
  await it.pass(it);
  assert.equal(it.world.typed.length, 1, "not behind the turn that reads the first part");
  it.world.state = "free";
  await it.pass(it);
  assert.equal(it.world.typed.length, 2);
});

test("nothing is typed after words left in the input, even when an earlier line is on screen", async (t) => {
  const it = await box(t);
  Object.assign(it.world, { state: "shown", isClear: false });
  await it.inbox.post(ID, "hello", FROM("a"));
  await it.pass(it);
  assert.deepEqual(it.world.typed, []);
  it.world.isClear = true;
  await it.pass(it);
  assert.deepEqual(it.world.typed, [WAKE_LINE]);
});

test("a transcript proves the message only by the context Claude attached", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "t.jsonl");
  await fs.writeFile(file, `{"attachment":{"type":"hook_success","stdout":"[${messageMark("abc")}]"}}\n`);
  assert.equal(await transcriptJoined(file, messageMark("abc")), false);
  await fs.appendFile(file, `{"attachment":{"type":"hook_additional_context","content":["[${messageMark("abc")}] hi"]}}\n`);
  assert.equal(await transcriptJoined(file, messageMark("abc")), true);
});
