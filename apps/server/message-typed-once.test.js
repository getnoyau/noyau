// SPDX-License-Identifier: AGPL-3.0-only
// A message the queue or an automatic sender types goes once, whatever the CLI does between two tries.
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
  test("automatic message, CLI busy 3 s: once", { timeout: 30_000 }, async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    setTimeout(wake, 3000);
    await controller.submit(ID, NEXT, {});
    assert.deepEqual([state.sent, state.pastes], [[NEXT], 1]);
  });
  test("automatic message arriving between two passes of someone else's settle: once", { timeout: 30_000 }, async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    setTimeout(async () => { wake(); }, 2900);
    await Promise.allSettled([controller.submit(ID, NEXT, {}), controller.submit(ID, SHORT_FIRST, {})]);
    assert.deepEqual([state.sent.length, state.pastes], [2, 2]);
  });
  test("swallowed enter, automatic: once", { timeout: 60_000 }, async () => {
    const { controller, state } = terminal({ swallow: 6 });
    await controller.submit(ID, NEXT, {}).catch(() => {});
    await controller.submit(ID, SHORT_FIRST, {});
    assert.deepEqual([state.sent, state.pastes], [[NEXT, SHORT_FIRST], 2]);
  });

  const withOutbox = async (t, { controller, state }) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "typed-once-"));
    // A write still under way would put its file back in the folder being removed.
    t.after(async () => { await controller.outbox.queue; await fs.rm(directory, { recursive: true, force: true }); });
    controller.outbox = new MessageOutbox({
      file: path.join(directory, "outbox.json"), incoming: async () => state.sent.map((text) => ({ text, at: null })), stateOf: async () => "typed",
      send: (id, text, isInInput, onEnter, onPaste, onLost) => controller.sendKept(id, text, { onEnter, onPaste, onLost }),
    });
    return controller.outbox;
  };

  test("queued automatic message, CLI busy 3 s: one copy and an empty queue", { timeout: 30_000 }, async (t) => {
    const pane = terminal();
    const outbox = await withOutbox(t, pane);
    pane.state.isBusy = true;
    setTimeout(pane.wake, 3000);
    await pane.controller.submit(ID, LONG, { durable: true });
    for (let pass = 0; pass < 3; pass += 1) await outbox.tick();
    assert.deepEqual([pane.state.sent, pane.state.pastes, outbox.items.length], [[LONG], 1, 0]);
  });

  test("a retry that finds the message already received types nothing", { timeout: 30_000 }, async (t) => {
    const pane = terminal();
    const outbox = await withOutbox(t, pane);
    pane.state.isBusy = true;
    // The CLI reads again and the person presses Enter on it, just after it is found pasted and not drawn: no clock decides.
    const pasted = outbox.pasted.bind(outbox);
    outbox.pasted = async (item, paste) => {
      await pasted(item, paste);
      pane.wake();
      if (pane.state.input) { pane.state.sent.push(pane.state.input); pane.state.input = ""; }
    };
    await pane.controller.submit(ID, NEXT, { durable: true });
    for (let pass = 0; pass < 3; pass += 1) await outbox.tick();
    assert.deepEqual([pane.state.sent, pane.state.pastes, outbox.items.length], [[NEXT], 1, 0]);
  });

  test("the same words sent by someone else are a second message", { timeout: 30_000 }, async () => {
    const { controller, state, wake } = terminal();
    state.isBusy = true;
    setTimeout(wake, 2900);
    await Promise.allSettled([send(controller, NEXT), controller.submit(ID, NEXT, {})]);
    assert.deepEqual([state.sent, state.pastes], [[NEXT, NEXT], 2]);
  });

  test("the sender hears at once that unsent text in the terminal holds the message", { timeout: 30_000 }, async (t) => {
    const pane = terminal();
    await withOutbox(t, pane);
    Object.assign(pane.state, { input: "half a sentence of my own", isDrafting: true });
    assert.deepEqual(await send(pane.controller, NEXT, { durable: true }), { confirmed: false, isWaiting: true, arrived: false, isDraft: true });
    assert.equal(pane.state.pastes, 0);
  });

  test("a silent agent's retry while its text is pasted and not drawn: once, in order, whatever the number of retries", { timeout: 30_000 }, async (t) => {
    const pane = terminal();
    const outbox = await withOutbox(t, pane);
    outbox.stateOf = async (id, text) => (pane.controller.holdsPaste(id, text.trim()) ? "typed" : "free");
    pane.state.isBusy = true;
    const first = pane.controller.submit(ID, LONG, { durable: true }).catch(() => {});
    const second = pane.controller.submit(ID, NEXT, { durable: true }).catch(() => {});
    await new Promise((resolve) => { setTimeout(resolve, 4000); });
    for (let retry = 0; retry < 3; retry += 1) await Promise.race([outbox.retryNow(ID), new Promise((resolve) => { setTimeout(resolve, 1500); })]);
    await outbox.markSilent(ID, 1);
    pane.wake();
    await Promise.all([first, second]);
    for (let pass = 0; pass < 4; pass += 1) await outbox.retryNow(ID);
    assert.deepEqual([pane.state.sent, pane.state.pastes, outbox.items.length], [[LONG, NEXT], 2, 0]);
  });

  test("a retry over the person's own unsent text types nothing", { timeout: 30_000 }, async (t) => {
    const pane = terminal();
    const outbox = await withOutbox(t, pane);
    outbox.stateOf = async (id, text) => (await pane.controller.holdsDraft(id, text) ? "draft" : "free");
    Object.assign(pane.state, { input: "half a sentence of my own", isDrafting: true });
    outbox.release(outbox.add(ID, NEXT));
    for (let pass = 0; pass < 3; pass += 1) await outbox.retryNow(ID);
    assert.deepEqual([pane.state.pastes, pane.state.input], [0, "half a sentence of my own"]);
    Object.assign(pane.state, { input: "", isDrafting: false });
    for (let pass = 0; pass < 2; pass += 1) await outbox.retryNow(ID);
    assert.deepEqual([pane.state.sent, pane.state.pastes], [[NEXT], 1]);
  });
});
