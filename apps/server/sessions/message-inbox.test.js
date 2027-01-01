// SPDX-License-Identifier: AGPL-3.0-only
// Messages read from an inbox: none lost, none twice, in order, whole, and never in front of the person's.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { HOOK_TEXT_BUDGET, HOOK_MAX_CHARS, WAKE_LINE, hookContext, messageText } from "./inbox-line.js";
import { MessageInbox } from "./message-inbox.js";
import { MessageOutbox } from "./message-outbox.js";
import { SilentAgents, silenceCause } from "./silent-agents.js";
import { conversationEvents, parseTranscriptLine } from "../transcript-events.js";
import { transcriptJoined } from "./transcript-joined.js";

const ID = "noyau-agent-reader";
const FROM = (name) => ({ sessionId: name, profileId: "p" });

async function box(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  const world = { state: "free", typed: [], entered: 0, isClear: true, maxBytes: 25_000, proven: new Set(), failed: [], doubtful: [], blocked: [], now: 1_000_000, on: true };
  const make = async () => {
    const outbox = await new MessageOutbox({ file: path.join(directory, "outbox.json"), incoming: async () => [], stateOf: async () => world.state, send: async () => assert.fail("a boxed message is never typed"), onFailed: (item, { reason, isDoubtful }) => { world.failed.push(reason); world.doubtful.push(isDoubtful); }, onBlocked: (item, why) => world.blocked.push(why), now: () => world.now }).load();
    const inbox = new MessageInbox({ outbox, type: async (id, line) => world.typed.push(line), enter: async () => { world.entered += 1; }, hasProof: async (id, messageId) => world.proven.has(messageId), isInputClear: async () => world.isClear, maxBytes: () => world.maxBytes, isEnabled: () => world.on, now: () => world.now });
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
  await it.inbox.post(ID, "y".repeat(12_000), FROM("c"));
  const taken = await it.inbox.take(ID, { by: "hook", maxChars: HOOK_TEXT_BUDGET });
  assert.deepEqual([taken.messages.length, taken.left], [1, 2]);
  assert.ok(hookContext(taken).length <= HOOK_MAX_CHARS);
  assert.deepEqual(it.outbox.items.map((item) => Boolean(item.deliveredAtMs)), [true, false, false]);
  const rest = await it.inbox.take(ID, { by: "inbox" });
  assert.equal(rest.messages.at(-1).text.length, 12_000, "the command gives what the hook cannot");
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

const rest = async (it, minutes) => { it.world.now += minutes * 60_000; await it.pass(it); };

test("a message too long for the hook is not retyped at each rest: the line keeps its pauses", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "y".repeat(20_000), FROM("a"));
  await it.pass(it);
  assert.equal((await it.inbox.take(ID, { by: "hook", maxChars: HOOK_TEXT_BUDGET })).messages.length, 0);
  await it.pass(it);
  assert.equal(it.world.typed.length, 1);
});

test("after four lines and nothing read, no more is typed, the author hears once and the silent-agent alert sees it", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "hello", FROM("a"));
  await it.pass(it);
  for (let round = 0; round < 8; round += 1) await rest(it, 20);
  assert.deepEqual([it.world.typed.length, it.world.blocked], [4, ["unread"]]);
  await it.inbox.post(ID, "another", FROM("b"));
  await rest(it, 20);
  assert.equal(it.world.typed.length, 4);
  const told = [];
  const silent = new SilentAgents({ waiting: () => it.outbox.waiting(), look: async () => silenceCause({ state: "available" }), retry: () => it.outbox.retryNow(ID), mark: (id, atMs) => it.outbox.markSilent(id, atMs), tell: async (id, silence) => told.push(silence.count), alerts: () => [], clear: async () => {}, now: () => it.world.now });
  for (let look = 0; look < 3; look += 1) { await silent.tick(); it.world.now += 20 * 60_000; }
  assert.deepEqual(told, [2]);
});

test("given and never proven, its author is told it may have arrived", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "hello", FROM("a"));
  for (let delivery = 0; delivery < 3; delivery += 1) { await it.inbox.take(ID, { by: "inbox" }); await rest(it, 10); }
  assert.deepEqual(it.world.doubtful, [true]);
});

test("one too long for its engine to print whole leaves the box and is typed", async (t) => {
  const it = await box(t);
  await it.inbox.post(ID, "é".repeat(5000), FROM("a"));
  await it.inbox.post(ID, "short", FROM("b"));
  it.world.maxBytes = 8000;
  await it.pass(it);
  assert.deepEqual(it.outbox.items.map((item) => [item.text.length, item.isBoxed]), [[5000, false], [5, true]]);
  assert.deepEqual((await it.inbox.take(ID, { by: "inbox" })).messages.map((message) => message.text), ["short"]);
});

test("an output cut in the middle proves nothing, though both its ends are there", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "t.jsonl");
  const codex = (output) => `${JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: "c", output: `Chunk ID: 1\nOutput:\n${output}` } })}\n`;
  await fs.writeFile(file, codex(messageText({ id: "abc", text: "first …3 tokens truncated… last" })));
  assert.equal(await transcriptJoined(file, "abc", "first middle part last"), false);
  await fs.appendFile(file, codex(messageText({ id: "abc", text: "first middle part last" })));
  assert.equal(await transcriptJoined(file, "abc", "first middle part last"), true);
});

const attachment = (content) => JSON.stringify({ type: "attachment", attachment: { type: "hook_additional_context", content: [content] }, timestamp: "2027-01-01T10:00:01Z" });
const result = (content) => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content }] }, timestamp: "2027-01-01T10:00:02Z" });
const said = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text }, timestamp: "2027-01-01T10:00:00Z" });
const NOTE = "[Message inter-agent de « Writer »]:\nThe build is green.";

test("the command's own output proves a message whose acknowledgement was lost; a preview of it does not", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "t.jsonl");
  const whole = messageText({ id: "abc", text: NOTE });
  await fs.writeFile(file, result(whole.slice(0, 60)) + "\n");
  assert.equal(await transcriptJoined(file, "abc", NOTE), false);
  await fs.appendFile(file, result(whole) + "\n");
  assert.equal(await transcriptJoined(file, "abc", NOTE), true);
});

test("in the conversation each joined message is an agent's, once, and the wake line is nobody's", () => {
  const joined = hookContext({ messages: [{ id: "aaa", text: NOTE }, { id: "bbb", text: NOTE.replace("Writer", "Tester") }], left: 1 });
  const entries = [said(WAKE_LINE), attachment(joined), result(messageText({ id: "aaa", text: NOTE })), said("my own words")].map((line) => parseTranscriptLine(line, "claude")).filter(Boolean);
  const events = conversationEvents(entries).map(({ kind, from, text }) => [kind, from, text]);
  assert.deepEqual(events, [["agent", "Writer", "The build is green."], ["agent", "Tester", "The build is green."], ["founder", null, "my own words"]]);
  // A file that merely quotes the format is not a message.
  assert.equal(parseTranscriptLine(result(`1\t${messageText({ id: "ccc", text: NOTE })}`), "claude"), null);
});

test("a transcript proves the message only by the context Claude attached, not by the hook's raw output", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "inbox-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "t.jsonl");
  const whole = messageText({ id: "abc", text: "hi" });
  await fs.writeFile(file, `${JSON.stringify({ attachment: { type: "hook_success", stdout: whole } })}\n`);
  assert.equal(await transcriptJoined(file, "abc", "hi"), false);
  await fs.appendFile(file, `${attachment(whole)}\n`);
  assert.equal(await transcriptJoined(file, "abc", "hi"), true);
});
