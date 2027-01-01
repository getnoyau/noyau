// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { CodexCapacityRetry } from "../codex-capacity-retry.js";
import { unstickPlan } from "../submit-confirm.js";
import { TmuxController } from "../tmux.js";
import { AgentStop, STOP_HOLD_MS, codexTerminals } from "./agent-stop.js";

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

test("an agent that never stops is reported as such, with a bounded number of keys", async () => {
  const { stop, keys, states } = setup({ screen: () => claude.working, key() {} });
  assert.deepEqual(await stop.stop(ID, { byPerson: true }), { stopped: false });
  assert.equal(keys.length, 6);
  assert.deepEqual(states, []);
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

test("a message whose sending was stopped is not sent again", async () => {
  const pane = swallowingPane({ onFirstEnter: (stop) => setTimeout(() => stop.hold(ID), 20) });
  assert.equal((await pane.tmux.submit(ID, "work to stop")).confirmed, false);
  assert.deepEqual([pane.left(), pane.enters()], ["work to stop", 1]);
});

test("an agent nothing may write to is sent nothing, queued or at once, and the order of sends is kept", async () => {
  const pane = swallowingPane();
  pane.tmux.refusal = async ({ byPerson }) => new Error(byPerson ? "standby, person" : "standby");
  await assert.rejects(pane.tmux.submit(ID, "from a schedule"), /^Error: standby$/);
  await assert.rejects(pane.tmux.submit(ID, "from a person", { force: true, byPerson: true }), /standby, person/);
  assert.equal(pane.enters(), 0);
});
