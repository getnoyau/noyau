// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";
import { PendingPastes } from "./pending-paste.js";
import { MessageOutbox } from "./sessions/message-outbox.js";
import { TmuxController } from "./tmux.js";
import { TMUX_SEPARATOR } from "./tmux-commands.js";

const ID = "noyau-agent-busy";
const RULE = "─".repeat(100);
// The shape of the message that was pasted four times: several lines, blank lines, indents. Made-up words.
const LONG = ["Here is the plan for the made-up garden.", "", "    water the ferns on the north wall before noon", "    move the two clay pots under the awning", "", ...Array.from({ length: 12 }, (_, index) => `step ${index + 1}: note what grew along the fence`), "", "Thank you."].join("\n");
const SHORT_FIRST = ["Hello", "", "The gate at the bottom of the garden sticks again."].join("\n");
const NEXT = "And close the shed door after that, please.";

/** A Claude terminal in memory. While busy it reads nothing: keys wait, and are read all at once, in order. */
function terminal({ lose = 0, swallow = 0 } = {}) {
  const state = { input: "", sent: [], queue: [], isBusy: false, lose, swallow, pastes: 0, pid: 100, isSpinning: false, frame: 0, isDrafting: false };
  const clock = { now: 1_000_000 };
  const shown = () => (state.input.split("\n").length > 10 ? `[Pasted text #1 +${state.input.split("\n").length - 1} lines]` : state.input.replaceAll("\n", "\n  "));
  const screen = () => [`● Working on it ${state.isSpinning ? (state.frame += 1) : ""}.`, RULE, `❯ ${shown()}`, RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
  const read = (key) => {
    if (key.literal !== undefined) {
      if (state.lose > 0) state.lose -= 1; else state.input += key.literal;
    } else if (key.name === "C-m" && state.input) {
      if (state.swallow > 0) state.swallow -= 1; else { state.sent.push(state.input); state.input = ""; }
    }
  };
  const wake = () => { state.isBusy = false; for (const key of state.queue.splice(0)) read(key); };
  const press = (args) => {
    if (args[0] !== "send-keys" || args.includes("-X")) return;
    const literal = args.includes("-l") ? args.at(-1) : undefined;
    if (literal !== undefined) state.pastes += 1;
    const key = literal === undefined ? { name: args.at(-1) } : { literal };
    if (state.isBusy) state.queue.push(key); else read(key);
  };
  const controller = new TmuxController({ store: { get: () => ({ assistant: "claude" }), set: async () => {} }, workspaceRoot: os.tmpdir() });
  Object.assign(controller, {
    exists: async () => true, capture: async () => screen(), captureVisible: async () => screen(), captureStyled: async () => screen(), panePid: async () => state.pid,
    run: async (args) => {
      let command = [];
      for (const arg of [...args, TMUX_SEPARATOR]) { if (arg === TMUX_SEPARATOR) { press(command); command = []; } else command.push(arg); }
      return { stdout: "" };
    },
  });
  const proof = { isAtRest: async () => true, hasEndedTurnSince: async () => false, hasArrived: async (id, text) => state.sent.includes(text), hasDraft: () => state.isDrafting };
  controller.pasteProof = proof;
  controller.pendingPastes = new PendingPastes({ screen: (id) => controller.captureStyled(id), panePid: (id) => controller.panePid(id), proof: () => proof, now: () => clock.now });
  controller.inputGate = { hasDraft: () => state.isDrafting, busy: () => false, waitFree: async () => {} };
  return { controller, state, clock, wake, proof };
}
const send = (controller, text, options = {}) => controller.submit(ID, text, { force: true, ...options });

// Each test has a terminal and a clock of its own and spends its time waiting: together they take as long as the longest.
describe("at the same time", { concurrency: true }, () => {
  for (const [name, text] of [["the long message", LONG], ["a short first paragraph", SHORT_FIRST]]) {
    for (const seconds of [5, 10, 30]) {
      test(`a CLI that reads nothing for ${seconds} s gets ${name} once, with one Enter`, { timeout: 30_000 }, async () => {
        const { controller, state, clock, wake } = terminal();
        state.isBusy = true;
        await assert.rejects(send(controller, text), (error) => error.isWaiting && /the agent is busy/.test(error.message));
        clock.now += seconds * 1000;
        assert.equal((await controller.settlePaste(ID)).state, "waiting", "empty for less than a minute proves nothing");
        wake();
        assert.equal((await controller.settlePaste(ID)).state, "sent");
        assert.deepEqual([state.sent, state.pastes], [[text], 1]);
      });
    }
  }

  test("a second message types nothing until the first has its Enter, and both arrive once, in order", { timeout: 30_000 }, async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    await assert.rejects(send(controller, LONG), { isWaiting: true });
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    assert.equal(state.pastes, 1);
    wake();
    await send(controller, NEXT);
    assert.deepEqual(state.sent, [LONG, NEXT]);
  });

  test("a text whose Enter was swallowed leaves first: the next one is never glued to it", { timeout: 60_000 }, async () => {
    const { controller, state } = terminal({ swallow: 6 });
    assert.equal((await send(controller, SHORT_FIRST)).confirmed, false);
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    assert.deepEqual([state.input, state.pastes], [SHORT_FIRST, 1]);
    await send(controller, NEXT);
    assert.deepEqual(state.sent, [SHORT_FIRST, NEXT]);
  });

  for (const [name, change] of [
    ["the agent was relaunched", ({ state }) => { state.pid = 200; }],
    ["a turn ended and the input stayed empty", ({ proof }) => { proof.hasEndedTurnSince = async () => true; }],
    ["the agent was at rest and empty for a minute", () => {}],
  ]) {
    test(`a lost paste is typed again once ${name}`, { timeout: 30_000 }, async () => {
      const setup = terminal({ lose: 1 });
      const { controller, state, clock } = setup;
      await assert.rejects(send(controller, NEXT), { isWaiting: true });
      change(setup);
      await controller.settlePaste(ID).then(async ({ state: found }) => {
        if (found !== "waiting") return;
        clock.now += 61_000;
        assert.equal((await controller.settlePaste(ID)).state, "none");
        assert.equal(controller.holdsPaste(ID), false);
      });
      await send(controller, NEXT);
      assert.deepEqual([state.sent, state.pastes], [[NEXT], 2]);
    });
  }

  test("a message the conversation already holds is never typed again, however long the input stays empty", { timeout: 30_000 }, async () => {
    const { controller, state, clock } = terminal({ lose: 1 });
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    state.sent.push(NEXT);
    clock.now += 61_000;
    assert.equal((await controller.settlePaste(ID)).state, "sent");
    assert.equal(state.pastes, 1);
  });

  test("the outbox keeps a waiting message across a restart: one paste, no failure", { timeout: 30_000 }, async (t) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "pending-paste-"));
    const { controller, state, wake } = terminal();
    t.after(async () => { await controller.outbox?.queue; await fs.rm(directory, { recursive: true, force: true }); });
    const failed = [];
    const deps = {
      file: path.join(directory, "outbox.json"), incoming: async () => state.sent.map((text) => ({ text, at: null })), stateOf: async () => "typed", onFailed: (item) => failed.push(item),
      send: (id, text, isInInput, onEnter, onPaste, onLost) => controller.sendKept(id, text, { onEnter, onPaste, onLost }),
    };
    controller.outbox = new MessageOutbox(deps);
    state.isBusy = true;
    assert.deepEqual(await controller.submit(ID, LONG, { force: true, durable: true }), { confirmed: false, isWaiting: true, arrived: false });
    await controller.outbox.queue;

    controller.pendingPastes.entries.clear();
    const restarted = await new MessageOutbox(deps).load();
    controller.outbox = restarted;
    for (const item of restarted.pastedItems()) controller.pending.note(item.sessionId, { text: item.text.trim(), pastedAtMs: item.pastedAtMs, panePid: item.panePid, onEnter: () => restarted.entered(item), onLost: () => restarted.lost(item) });
    for (let pass = 0; pass < 6; pass += 1) await restarted.tick();
    assert.equal(state.pastes, 1);
    wake();
    await restarted.tick();
    assert.deepEqual([state.sent, state.pastes, restarted.items.length, failed.length], [[LONG], 1, 0, 0]);
  });

  const outboxIn = async (t, deps) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "pending-paste-"));
    const outbox = new MessageOutbox({ file: path.join(directory, "outbox.json"), ...deps });
    // A write still under way would put its file back in the folder being removed.
    t.after(async () => { await outbox.queue; await fs.rm(directory, { recursive: true, force: true }); });
    return outbox;
  };

  test("after a try that was not taken, the outbox looks for the arrival before typing again", async (t) => {
    let typed = 0;
    const outbox = await outboxIn(t, { incoming: async () => [{ text: NEXT, at: null }], stateOf: async () => "free", send: async () => { typed += 1; } });
    const item = outbox.add(ID, NEXT);
    item.attempts = 1;
    outbox.release(item);
    await outbox.tick();
    assert.deepEqual([outbox.items.length, typed], [0, 0]);
  });

  const queued = (outbox, ...texts) => texts.map((text) => { const item = outbox.add(ID, text); outbox.release(item); return item; });

  test("the arrival of every message is looked for, not only the oldest one's", async (t) => {
    const outbox = await outboxIn(t, { incoming: async () => [{ text: NEXT, at: Date.now() + 1000 }, { text: SHORT_FIRST, at: Date.now() + 1000 }], stateOf: async () => "busy", send: async () => {} });
    queued(outbox, LONG, NEXT, SHORT_FIRST);
    await outbox.tick();
    assert.deepEqual(outbox.items.map((item) => item.text), [LONG]);
  });

  test("a few words glued to another queued message have arrived, and only then", async (t) => {
    let received = [];
    const outbox = await outboxIn(t, { incoming: async () => received, stateOf: async () => "busy", send: async () => {} });
    const [, short] = queued(outbox, NEXT, "yes, go on then");
    const later = short.atMs + 1000;
    for (const messages of [[{ text: "yes, go on then and something nobody queued", at: later }], [{ text: `${NEXT}yes, go on then`, at: short.atMs - 5000 }]]) {
      received = messages;
      await outbox.tick();
      assert.equal(outbox.items.length, 2, messages[0].text);
    }
    received = [{ text: `${NEXT}yes, go on then`, at: later }];
    await outbox.tick();
    assert.equal(outbox.items.length, 0);
  });

  test("after Enter, an empty input is enough, even in the middle of a turn", async () => {
    const { controller, state, proof } = terminal();
    proof.isAtRest = async () => false;
    controller.pending.note(ID, { text: NEXT, isEntered: true });
    assert.equal((await controller.settlePaste(ID)).state, "sent");
    assert.equal(state.pastes, 0);
  });

  test("a text the person sent with their own Enter is released at once by the conversation", async () => {
    const { controller, state, proof } = terminal();
    proof.isAtRest = async () => false;
    state.isBusy = true;
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    state.sent.push(NEXT);
    assert.equal((await controller.settlePaste(ID)).state, "sent");
    assert.equal(controller.holdsPaste(ID), false);
  });

  test("through a turn of ten minutes, the next messages go after 20 s of redraws and the lost one waits for its proof", { timeout: 60_000 }, async () => {
    const { controller, state, clock, proof } = terminal({ lose: 1 });
    let isWorking = true;
    proof.isAtRest = async () => !isWorking;
    state.isSpinning = true;
    await assert.rejects(send(controller, LONG), { isWaiting: true });
    await assert.rejects(send(controller, NEXT), { isWaiting: true }, "not before 20 s");
    clock.now += 21_000;
    await send(controller, NEXT);
    assert.deepEqual(state.sent, [NEXT]);
    clock.now += 10 * 60_000;
    await assert.rejects(send(controller, LONG), { isWaiting: true }, "no proof while the turn lasts");
    assert.equal(state.pastes, 2);
    isWorking = false;
    proof.hasEndedTurnSince = async () => true;
    await controller.settlePaste(ID);
    clock.now += 6_000;
    await send(controller, LONG);
    assert.deepEqual([state.sent, state.pastes], [[NEXT, LONG], 3]);
  });

  test("the outbox types the next message while the oldest is set aside", async (t) => {
    const sent = [];
    const outbox = await outboxIn(t, { incoming: async () => [], stateOf: async () => "free", isAside: (id, text) => text === LONG, send: async (id, text) => { sent.push(text); return { isWaiting: true }; } });
    queued(outbox, LONG, NEXT, SHORT_FIRST);
    await outbox.tick();
    assert.deepEqual(sent, [LONG, NEXT]);
  });

  test("a person's unsent text is never sent with a message, which waits until it is gone", async () => {
    const { controller, state } = terminal();
    state.isDrafting = true;
    state.input = "half a thought of my own";
    await assert.rejects(send(controller, NEXT), (error) => error.isWaiting && error.isDraft);
    assert.deepEqual([state.input, state.pastes, state.sent], ["half a thought of my own", 0, []]);
    state.input = "";
    await send(controller, NEXT);
    assert.deepEqual(state.sent, [NEXT]);
  });

  test("words typed behind a paste drawn late get no Enter from Noyau", async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    state.queue.push({ literal: " and my own words" });
    state.isDrafting = true;
    wake();
    const found = await controller.settlePaste(ID);
    assert.deepEqual([found.state, found.paste.isDraft, state.sent], ["waiting", true, []]);
  });

  test("the author hears once that an unsent draft holds their message", async (t) => {
    const blocked = [];
    let now = 1_000_000;
    const outbox = await outboxIn(t, { incoming: async () => [], stateOf: async () => "draft", send: async () => {}, onBlocked: (item, why) => blocked.push(why), now: () => now });
    queued(outbox, NEXT);
    await outbox.tick();
    now += 3 * 60_000;
    await outbox.tick();
    await outbox.tick();
    assert.deepEqual(blocked, ["draft"]);
  });

  test("the same words sent again are a new message, typed like any other", async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    await assert.rejects(send(controller, NEXT), { isWaiting: true });
    wake();
    await send(controller, NEXT);
    assert.deepEqual(state.sent, [NEXT, NEXT]);
  });
});
