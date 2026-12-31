// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { Bridge } from "../acp-bridge.mjs";
import { CodexCapacityRetry } from "../codex-capacity-retry.js";
import { unstickPlan } from "../submit-confirm.js";
import { TmuxController } from "../tmux.js";
import { AgentStop, STOP_HOLD_MS, codexTerminals, liveSubagents, stopKey } from "./agent-stop.js";

const ID = "noyau-a";
// Screens recorded on Claude Code 2.1.358 and Codex 0.180.0.
const RULE = "─".repeat(60);
const claude = { working: `✻ Dilly-dallying… (6s · ↓ 48 tokens)\n${RULE}\n❯ \n${RULE}\n  ⏸ manual mode on · esc to interrupt`, idle: `∷ Interrupted · What should Claude do instead?\n${RULE}\n❯ \n${RULE}\n  ⏸ manual mode on · ? for shortcuts` };
const codex = { working: "• Working (16s • esc to interrupt) · 1 background terminal running · /ps to view · /stop to close\n› Ask Codex to do anything", idle: "■ Conversation interrupted\n  1 background terminal running · /ps to view · /stop to close\n› Ask Codex to do anything", closed: "• Stopping all background terminals.\n› Ask Codex to do anything" };

// cli: { screen(), key(name) } stands for the engine in the pane; time only moves when the code waits.
function setup(cli, { assistant = "claude", subagents = () => [], sentText = () => "" } = {}) {
  let clock = 1_000_000;
  const entries = new Map([[ID, { assistant, transcriptPath: "/t.jsonl" }]]);
  const keys = [];
  const states = [];
  const tmux = {
    invalidateReads() {},
    returnToComposer: async () => ({ ok: true, kind: null, closed: false }),
    capture: async () => cli.screen(),
    captureVisible: async () => cli.screen(),
    submit: async (_id, text) => { keys.push(`text:${text}`); cli.key(`text:${text}`); },
    run: async (args) => {
      if (args.includes("-X")) return;
      for (const key of args.slice(3)) { keys.push(key); cli.key(key); }
    },
  };
  const stop = new AgentStop({
    store: { get: (id) => entries.get(id), set: async (id, value) => { entries.set(id, value); } },
    tmux,
    subagentReader: { list: async () => subagents(clock) },
    setAgentState: async (_id, state) => { states.push(state); },
    sentText,
    now: () => clock,
    wait: async (ms) => { clock += ms; cli.tick?.(clock); },
  });
  return { stop, keys, states, entries, tick: (ms) => { clock += ms; } };
}

test("Claude: one Escape stops a turn, and the stop is confirmed", async () => {
  let working = true;
  const { stop, keys, states } = setup({ screen: () => (working ? claude.working : claude.idle), key: () => { working = false; } });
  assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: true });
  assert.deepEqual(keys, ["Escape"]);
  assert.deepEqual(states, ["available"]);
});

test("Claude: a queued message starts right after Escape, it is stopped too", async () => {
  let turns = 3;
  const { stop, keys } = setup({ screen: () => (turns ? claude.working : claude.idle), key: () => { turns -= 1; } });
  assert.equal((await stop.stop(ID)).stopped, true);
  assert.deepEqual(keys, ["Escape", "Escape", "Escape"]);
});

test("Claude: background subagents ignore Escape; Ctrl+X Ctrl+K twice stops them, then the turn their notice starts", async () => {
  let presses = 0, running = true, notice = false;
  const cli = {
    screen: () => (notice ? claude.working : claude.idle),
    key: (key) => {
      if (key === "C-k" && (presses += 1) === 2) { running = false; notice = true; }
      if (key === "Escape") notice = false;
    },
  };
  const { stop, keys } = setup(cli, { subagents: (now) => [{ id: "s", running, updatedAt: new Date(now).toISOString() }] });
  assert.deepEqual(await stop.stop(ID), { stopped: true });
  assert.deepEqual(keys, ["C-x", "C-k", "C-x", "C-k", "Escape"]);
});

test("Claude: subagents lost in a restart no longer keep the agent working", async () => {
  const updatedAt = new Date(900_000).toISOString();
  const lost = { id: "s", running: true, updatedAt };
  const { stop, entries } = setup({ screen: () => `          No background agents running\n${claude.idle}`, key() {} }, { subagents: () => [lost] });
  assert.deepEqual(await stop.stop(ID), { stopped: true });
  assert.equal(liveSubagents([lost], entries.get(ID))[0].running, false);
  // One that writes again is alive.
  assert.equal(liveSubagents([{ ...lost, updatedAt: new Date(9_000_000).toISOString() }], entries.get(ID))[0].running, true);
});

test("an idle agent gets no key: Escape would edit its previous message", async () => {
  const { stop, keys } = setup({ screen: () => codex.closed, key() {} }, { assistant: "codex" });
  assert.deepEqual(await stop.stop(ID), { stopped: true });
  assert.deepEqual(keys, []);
});

test("Codex: the stop tells which commands it left running, and closes them on request", async () => {
  let screen = codex.working;
  const { stop, keys } = setup({ screen: () => screen, key: (key) => { screen = key === "Escape" ? codex.idle : codex.closed; } }, { assistant: "codex" });
  assert.equal(codexTerminals(codex.idle), 1);
  assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: true, background: 1 });
  assert.deepEqual(await stop.stopBackground(ID), { stopped: true });
  assert.deepEqual(keys, ["Escape", "text:/stop"]);
});

test("OpenCode wants Escape twice", async () => {
  let presses = 0;
  const { stop, keys } = setup({ screen: () => (presses < 2 ? `⠹ Working  esc ${presses ? "again to " : ""}interrupt` : "┃ Build · Big Pickle\n? for shortcuts"), key: () => { presses += 1; } }, { assistant: "opencode" });
  assert.equal((await stop.stop(ID)).stopped, true);
  assert.deepEqual(keys, ["Escape", "Escape"]);
});

test("each engine gets the key its screen names", () => {
  for (const [assistant, screen, key] of [
    ["claude", "a page about ctrl+c to stop", "Escape"], ["codex", codex.working, "Escape"], ["antigravity", "⣾ Running esc to cancel", "Escape"],
    ["gemini", "⠏ Thinking (esc to cancel, 3s)", "Escape"], ["copilot", "Working ctrl+c interrupt", "C-c"], ["pi", "── ⠹ Working ───", "Escape"],
    ["cursor", "⠹ Generating  ctrl+c to stop", "C-c"], ["kiro", "⠹ Thinking…", "C-c"], ["acp", "⠹ Thinking (ctrl-c to interrupt)", "C-c"], ["shell", "", "C-c"],
  ]) assert.equal(stopKey(assistant, screen), key, assistant);
});

test("an agent that never stops is reported as such, with a bounded number of keys", async () => {
  const { stop, keys, states } = setup({ screen: () => claude.working, key() {} });
  assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: false });
  assert.equal(keys.length, 6);
  assert.deepEqual(states, []);
});

test("a message put back in the input is cleared there and given back", async () => {
  const text = "HANG line one\nline two\nline three";
  let screen = claude.working;
  const { stop, keys } = setup({ screen: () => screen, key: (key) => { if (key === "Escape") screen = claude.idle.replace("❯ ", "❯ HANG line one\n  line two\n  line three"); } });
  assert.deepEqual(await stop.stop(ID, { byPerson: true, pending: [text, "another one"] }), { stopped: true, restored: [text] });
  assert.ok(keys.filter((key) => key === "C-u").length >= 3);
});

test("a draft that is not a sent message stays in the input", async () => {
  let working = true;
  const { stop, keys } = setup({ screen: () => (working ? claude.working : claude.idle).replace("❯ ", "❯ my own draft"), key: () => { working = false; } });
  assert.deepEqual(await stop.stop(ID, { byPerson: true, pending: ["sent before"] }), { stopped: true });
  assert.deepEqual(keys, ["Escape"]);
});

test("writing to the agent during the stop ends it: the new message is not interrupted", async () => {
  let working = true, stop = null;
  const cli = { screen: () => (working ? claude.working : claude.idle), key: () => { working = false; }, tick: () => { stop.release(ID); working = true; } };
  const made = setup(cli);
  ({ stop } = made);
  assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: true });
  assert.deepEqual(made.keys, ["Escape"]);
});

test("after a stop by the person, nothing automatic starts the work again until they write or the hold ends", async () => {
  const { stop, tick } = setup({ screen: () => claude.idle, key() {} });
  await stop.stop(ID);
  assert.equal(stop.isHeld(ID), false, "a stop by Noyau itself holds nothing");
  await stop.stop(ID, { byPerson: true });
  assert.equal(stop.isHeld(ID), true);
  assert.equal(unstickPlan({ screen: "❯ HANG now", text: "HANG now", held: true }), "stopped");
  assert.equal(unstickPlan({ screen: "❯ HANG now", text: "HANG now" }), "enter");
  const sent = [];
  const retry = new CodexCapacityRetry({ tmux: { isHeld: (id) => stop.isHeld(id), list: async () => [{ id: ID, managed: true, assistant: "codex" }], capture: async () => "Selected model is at capacity. Please try a different model.", submit: async (_id, text) => { sent.push(text); } }, providerState: { get: () => ({ windows: [{ remainingPercent: 50 }] }) } });
  await retry.check();
  assert.deepEqual(sent, []);
  tick(STOP_HOLD_MS);
  assert.equal(stop.isHeld(ID), false);
  await retry.check();
  assert.deepEqual(sent, ["continue"]);
  stop.hold(ID);
  stop.release(ID);
  assert.equal(stop.isHeld(ID), false);
});

test("two presses share one stop", async () => {
  let working = true;
  const { stop, keys } = setup({ screen: () => (working ? claude.working : claude.idle), key: () => { working = false; } });
  await Promise.all([stop.stop(ID, { byPerson: true }), stop.stop(ID, { byPerson: true })]);
  assert.deepEqual(keys, ["Escape"]);
});

test("ACP bridge: Escape cancels a running turn like Ctrl+C, and leaves an idle prompt alone", () => {
  const sent = [];
  const bridge = new Bridge({}, { stdin: {}, stdout: { write() {}, columns: 80 } });
  Object.assign(bridge, { sessionId: "s", connection: { notify: (method) => sent.push(method) } });
  bridge.mode = "idle";
  bridge.input = "draft";
  bridge.onKey({ name: "escape" });
  assert.deepEqual([sent, bridge.input], [[], "draft"]);
  bridge.mode = "busy";
  bridge.onKey({ name: "escape" });
  bridge.onKey({ name: "ctrl-c" });
  assert.deepEqual(sent, ["session/cancel", "session/cancel"]);
});

// The real controller over a CLI that swallows the first Enter: the message stays typed until a second one.
function swallowingPane({ onFirstEnter = () => {}, assistant = "claude" } = {}) {
  let input = "", enters = 0;
  const tmux = new TmuxController({ store: { get: () => ({ assistant }) }, workspaceRoot: "/tmp" });
  const stop = new AgentStop({ store: { get: () => ({ assistant }) }, tmux, subagentReader: { list: async () => [] }, setAgentState: async () => {} });
  const screen = () => claude.idle.replace("❯ ", `❯ ${input}`);
  Object.assign(tmux, {
    isHeld: (id) => stop.isHeld(id),
    stoppedSince: (id, at) => stop.stoppedSince(id, at),
    releaseHold: (id) => stop.release(id),
    exists: async () => true,
    capture: async () => screen(),
    captureVisible: async () => screen(),
    captureStyled: async () => screen(),
    run: async (args) => {
      if (args.includes("-l")) input += args.at(-1);
      if (args.at(-1) !== "C-m") return;
      enters += 1;
      if (enters === 1) onFirstEnter(stop); else input = "";
    },
  });
  return { tmux, stop, left: () => input, enters: () => enters };
}

test("a message sent after a stop still gets its second Enter, whoever sends it", async () => {
  const pane = swallowingPane();
  pane.stop.hold(ID);
  assert.deepEqual(await pane.tmux.submit(ID, "message from another agent"), { confirmed: true, retries: 1 });
  assert.deepEqual([pane.left(), pane.enters()], ["", 2]);
  assert.equal(pane.stop.isHeld(ID), true, "another agent's message does not end the hold");
});

test("Codex: /stop asked right after the stop gets its second Enter too", async () => {
  const pane = swallowingPane({ assistant: "codex" });
  assert.deepEqual(await pane.stop.stopBackground(ID), { stopped: true });
  assert.deepEqual([pane.left(), pane.enters()], ["", 2]);
});

test("a message whose sending was stopped is not sent again", async () => {
  const pane = swallowingPane({ onFirstEnter: (stop) => setTimeout(() => stop.hold(ID), 20) });
  assert.equal((await pane.tmux.submit(ID, "work to stop")).confirmed, false);
  assert.deepEqual([pane.left(), pane.enters()], ["work to stop", 1]);
});

test("a message written by a person ends the hold as soon as it is sent", async () => {
  const pane = swallowingPane();
  pane.stop.hold(ID);
  const sending = pane.tmux.submit(ID, "carry on", { byPerson: true });
  assert.equal(pane.stop.isHeld(ID), false);
  await sending;
});

test("an agent nothing may write to is sent nothing, queued or at once, and the order of sends is kept", async () => {
  const pane = swallowingPane();
  pane.tmux.refusal = async ({ byPerson }) => new Error(byPerson ? "standby, person" : "standby");
  await assert.rejects(pane.tmux.submit(ID, "from a schedule"), /^Error: standby$/);
  await assert.rejects(pane.tmux.submit(ID, "from a person", { force: true, byPerson: true }), /standby, person/);
  assert.equal(pane.enters(), 0);
});
