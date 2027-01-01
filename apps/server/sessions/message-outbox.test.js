// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { flushAllStores } from "../session-store.js";
import { MessageOutbox, holdsMessage, leavesTrace } from "./message-outbox.js";

const AGENT = "noyau-agent-a";
const TEXT = "[Message inter-agent de « Lead (Projet Atlas) »]:\nPlease close the browser tabs you opened, then report.";

/** The input held the text and Enter was pressed. */
const enter = (outbox, item) => { void outbox.entered(item); outbox.release(item); };

async function setup(t, { arrives = () => false, state = "free", kept = undefined, takes = () => true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-outbox-"));
  const opened = [];
  // A write still under way would put its file back in the folder being removed.
  t.after(async () => { await Promise.all(opened.map((outbox) => outbox.saved())); await fs.rm(dir, { recursive: true, force: true }); });
  const world = { now: 1_000_000, state, conversation: [], sent: [], failed: [], warned: [], alive: true, workedAt: 0 };
  const open = () => { const outbox = new MessageOutbox({
    file: path.join(dir, "message-outbox.json"), now: () => world.now, wait: async (ms) => { world.now += ms; },
    incoming: async () => (kept === null ? null : world.conversation), stateOf: async () => world.state,
    currentId: (id) => (world.alive ? id : null), ownerOf: () => "alex", onBlocked: (item) => world.warned.push(item.from),
    hasWorkedSince: async (_id, sinceMs) => world.workedAt > sinceMs,
    send: async (_id, text, isInInput, onEnter) => { world.sent.push(isInInput ? "enter" : text); if (!takes()) throw new Error("not taken"); await onEnter(); if (arrives(world.sent.length)) world.conversation.push({ text, at: world.now }); },
    onFailed: (_item, { reason, isDoubtful }) => { if (world.isDeaf) throw new Error("inbox unavailable"); world.failed.push(isDoubtful ? `doubt: ${reason}` : reason); },
  }); opened.push(outbox); return outbox; };
  const onDisk = async () => JSON.parse(await fs.readFile(path.join(dir, "message-outbox.json"), "utf8"));
  const later = async (outbox, ms) => { world.now += ms; await outbox.tick(); await outbox.saved(); };
  return { world, open, onDisk, later };
}

test("a message that never showed in the conversation is kept on disk and sent again after a restart, once", async (t) => {
  const { world, open, onDisk, later } = await setup(t, { arrives: () => true });
  const first = open();
  const item = first.add(AGENT, TEXT);
  enter(first, item);
  assert.equal(await first.settle(item), false, "nobody is told that it arrived");
  assert.equal((await onDisk()).length, 1);

  const second = await open().load();
  await later(second, 60_000);
  assert.deepEqual(world.sent, [TEXT]);
  assert.deepEqual(await onDisk(), []);
  await later(second, 600_000);
  assert.equal(world.sent.length, 1);
});

test("a message that arrived late is not sent a second time", async (t) => {
  const { world, open, later } = await setup(t);
  const outbox = open();
  const item = outbox.add(AGENT, TEXT);
  enter(outbox, item);
  await outbox.settle(item);
  world.conversation.push({ text: `<pasted_content id="a1">\n${TEXT.slice(0, 80)}</pasted_content id="a1">\n\n${TEXT.slice(80)}`, at: world.now });
  await later(outbox, 60_000);
  assert.deepEqual(world.sent, []);
  assert.equal(outbox.has([AGENT]), false);
});

test("nothing is typed while the agent works, shows the message, or was stopped by its person", async (t) => {
  for (const [state, left] of [["busy", true], ["working", true], ["shown", false], ["stopped", false]]) {
    const { world, open, later } = await setup(t, { state });
    const outbox = open();
    enter(outbox, outbox.add(AGENT, TEXT));
    await later(outbox, 120_000);
    assert.deepEqual(world.sent, [], state);
    assert.equal(outbox.has([AGENT]), left, state);
    assert.equal(world.failed.length, left ? 0 : 1, `${state}: never dropped without a word`);
  }
});

test("a text left in the input only needs Enter", async (t) => {
  const { world, open, later } = await setup(t, { state: "typed" });
  const outbox = open();
  enter(outbox, outbox.add(AGENT, TEXT));
  await later(outbox, 30_000);
  assert.deepEqual(world.sent, ["enter"]);
});

test("messages to one agent keep their order, and two identical ones need two arrivals", async (t) => {
  const { world, open, later } = await setup(t, { arrives: () => true });
  const outbox = open();
  for (const text of ["yes", "yes", "and now the second page, please"]) outbox.release(outbox.add(AGENT, text));
  for (let pass = 0; pass < 4; pass += 1) await later(outbox, 1_000);
  assert.deepEqual(world.sent, ["yes", "yes", "and now the second page, please"]);
  assert.equal(outbox.has([AGENT]), false);
});

test("a message that no input takes is tried a few times, then reported once; so is an agent that is gone", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const never = await setup(t, { takes: () => false });
  const outbox = never.open();
  outbox.release(outbox.add(AGENT, TEXT));
  for (let pass = 0; pass < 12; pass += 1) await never.later(outbox, 20 * 60_000);
  assert.equal(never.world.sent.length, 5);
  assert.deepEqual(never.world.failed, ["the agent never took it"]);

  const gone = await setup(t);
  gone.world.alive = false;
  const other = gone.open();
  other.release(other.add(AGENT, TEXT));
  await gone.later(other, 5_000);
  assert.deepEqual([gone.world.sent, gone.world.failed], [[], ["the agent is gone"]]);
});

test("an engine whose conversation cannot be read is trusted once its input took the text", async (t) => {
  const { world, open, later } = await setup(t, { kept: null });
  const outbox = open();
  const item = outbox.add(AGENT, TEXT);
  enter(outbox, item);
  assert.equal(await outbox.settle(item), true);
  await later(outbox, 600_000);
  assert.deepEqual(world.sent, []);
});

test("what counts as the same message", () => {
  assert.equal(holdsMessage(TEXT.replace("tabs", "windows"), TEXT), false, "same sender, other text");
  assert.equal(holdsMessage(`Before\n${TEXT}`, TEXT), true);
  assert.equal(holdsMessage("yes, but later", "yes"), false);
  assert.equal(holdsMessage(" yes\n", "yes"), true);
  assert.deepEqual(["/compact", "!ls", " ", "fix it"].map(leavesTrace), [false, false, false, true]);
});

test("a text wanted twice goes twice: the arrival of the first never counts for the second, even after a restart", async (t) => {
  const { world, open, later } = await setup(t, { arrives: () => true });
  const outbox = open();
  const [first, second] = [outbox.add(AGENT, "continue with the next page"), outbox.add(AGENT, "continue with the next page")];
  enter(outbox, first);
  world.now += 500;
  world.conversation.push({ text: first.text, at: world.now });
  assert.equal(await outbox.settle(first), true);
  enter(outbox, second);
  await outbox.saved();
  const again = await open().load();
  await later(again, 60_000);
  assert.deepEqual(world.sent, ["continue with the next page"]);

  // Written right after the arrival of the same text.
  const third = again.add(AGENT, "continue with the next page");
  enter(again, third);
  world.now += 200;
  await later(again, 60_000);
  assert.equal(world.sent.length, 2);
});

test("a message held by a menu is never typed, and its author hears about it once", async (t) => {
  const { world, open, later } = await setup(t, { state: "menu" });
  const outbox = open();
  outbox.release(outbox.add(AGENT, TEXT, { profileId: "sam", sessionId: "noyau-agent-lead" }));
  await later(outbox, 60_000);
  assert.deepEqual(world.warned, []);
  for (let pass = 0; pass < 5; pass += 1) await later(outbox, 120_000);
  assert.deepEqual([world.sent, world.warned], [[], [{ profileId: "sam", sessionId: "noyau-agent-lead" }]]);
});

test("the file is private to its owner and holds nothing once delivered", async (t) => {
  const { world, open, onDisk } = await setup(t);
  const outbox = open();
  const item = outbox.add(AGENT, TEXT);
  await outbox.saved();
  assert.equal((await fs.stat(outbox.file)).mode & 0o777, 0o600);
  assert.equal((await onDisk())[0].from.profileId, "alex");
  world.conversation.push({ text: TEXT, at: world.now });
  await outbox.settle(item);
  await outbox.saved();
  assert.doesNotMatch(await fs.readFile(outbox.file, "utf8"), /browser tabs/);
});

const DOUBT = "doubt: it was sent, but cannot be found in the conversation";

test("once Enter was pressed, a message that cannot be found goes one more time at most, then its author is told", async (t) => {
  const { world, open, later } = await setup(t);
  const outbox = open();
  enter(outbox, outbox.add(AGENT, "Publish the release now, please"));
  for (let pass = 0; pass < 30; pass += 1) await later(outbox, 60_000);
  assert.equal(world.sent.length, 1);
  assert.deepEqual(world.failed, [DOUBT]);
});

test("the limit holds across a restart", async (t) => {
  const { world, open, later } = await setup(t);
  const outbox = open();
  enter(outbox, outbox.add(AGENT, TEXT));
  await later(outbox, 25_000);
  assert.equal(world.sent.length, 1);
  const again = await open().load();
  for (let pass = 0; pass < 5; pass += 1) await later(again, 60_000);
  assert.equal(world.sent.length, 1);
  assert.deepEqual(world.failed, [DOUBT]);
});

test("an agent that worked after Enter gets nothing again: its author is told", async (t) => {
  for (const seenOn of ["screen", "conversation"]) {
    const { world, open, later } = await setup(t);
    const outbox = open();
    enter(outbox, outbox.add(AGENT, TEXT));
    if (seenOn === "screen") { world.state = "working"; await later(outbox, 25_000); world.state = "free"; }
    else world.workedAt = world.now + 1;
    for (let pass = 0; pass < 5; pass += 1) await later(outbox, 60_000);
    assert.deepEqual([world.sent, world.failed], [[], [DOUBT]], seenOn);
  }
});

test("tries where no input took the text do not count as sent", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  let taken = 0;
  const { world, open, later } = await setup(t, { takes: () => { taken += 1; return taken > 3; }, arrives: () => true });
  const outbox = open();
  outbox.release(outbox.add(AGENT, TEXT));
  for (let pass = 0; pass < 6; pass += 1) await later(outbox, 10 * 60_000);
  assert.equal(world.sent.length, 4);
  assert.deepEqual(world.failed, []);
  assert.equal(outbox.has([AGENT]), false);
});

test("the tries an open app asked for count too, and it gets no more once the message is given up", async (t) => {
  const { world, open, later } = await setup(t);
  const outbox = open();
  enter(outbox, outbox.add(AGENT, TEXT));
  assert.equal(outbox.isSpent(AGENT, TEXT), false);
  outbox.touch(AGENT, TEXT);
  assert.equal(outbox.isSpent(AGENT, TEXT), true);
  await later(outbox, 60_000);
  assert.deepEqual([world.sent, world.failed], [[], [DOUBT]]);
  assert.equal(outbox.isSpent(AGENT, TEXT), true);
  outbox.add(AGENT, TEXT);
  assert.equal(outbox.isSpent(AGENT, TEXT), false, "written again on purpose");
});

test("the text leaves the disk once its author knows, not before", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  const { world, open, onDisk, later } = await setup(t);
  world.isDeaf = true;
  const outbox = open();
  enter(outbox, outbox.add(AGENT, TEXT));
  outbox.touch(AGENT, TEXT);
  await later(outbox, 60_000);
  assert.equal((await onDisk())[0].text, TEXT);
  world.isDeaf = false;
  await later(outbox, 5_000);
  assert.deepEqual(world.failed, [DOUBT]);
  assert.doesNotMatch(JSON.stringify(await onDisk()), /browser tabs/);
  await later(outbox, 2 * 3_600_000);
  assert.deepEqual(await onDisk(), []);
  assert.equal(world.failed.length, 1);
});

test("the server waits for a message being written before it stops, and still stops when the disk refuses it", async (t) => {
  t.mock.method(console, "error", () => {});
  const { open, onDisk } = await setup(t);
  open().add(AGENT, TEXT);
  assert.equal(await flushAllStores(), true);
  assert.equal((await onDisk())[0].text, TEXT);

  const refused = new MessageOutbox({ file: path.join(import.meta.filename, "outbox.json") });
  refused.add(AGENT, TEXT);
  assert.equal(await flushAllStores(), true);
  await assert.rejects(refused.saved());
});
