// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionHandover } from "./session-handover.js";
import { SwitchJournal } from "./switch-journal.js";

const id = "noyau-agent-1";
const before = { name: "Atlas", assistant: "codex", cwd: "/repo", threadId: "thread-1", model: "gpt", switchedAt: null, contextEvents: [] };

// A fake terminal: `pid` changes when the engine is replaced, null when the terminal is gone.
async function fixture(t, { create, outcome = { running: true } } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-switch-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const records = new Map([[id, { ...before }]]);
  const store = { get: (key) => records.get(key), set: async (key, value) => { records.set(key, value); }, all: () => Object.fromEntries(records) };
  const calls = [];
  const tmux = {
    pid: "100",
    run: async () => ({ stdout: tmux.pid ? `${tmux.pid}\n` : "" }),
    exists: async () => Boolean(tmux.pid),
    restartAgent: async (options) => { calls.push(["restart", options.assistant, options.threadId]); },
    restoreOne: async (key) => { calls.push(["restore", store.get(key).assistant]); },
    launchOutcome: async () => outcome,
    create: create ? () => create({ tmux, store }) : async () => {
      tmux.pid = "200";
      await store.set(id, { ...store.get(id), assistant: "claude", threadId: null, switchedAt: "2026-12-25T10:00:00.000Z" });
      return { id };
    },
  };
  const notices = [];
  const journal = new SwitchJournal({ directory, store, tmux, settleMs: 100, pollMs: 5, onRollback: async (notice) => { notices.push(notice); } });
  const handover = new SessionHandover({ store, tmux, handover: {}, primaryProfileId: "owner", journal, agentMemory: { capture: async () => {}, isLegacy: () => true } });
  handover.capturedHistory = async () => [{ direction: "in", text: "Ship it" }];
  const spawn = () => handover.spawn({ sessionId: id, session: { id, assistant: "codex", cwd: "/repo" }, metadata: store.get(id), target: "claude", prompt: "x", replace: true });
  const waiting = () => fs.readdir(directory);
  const settled = async () => { for (let turn = 0; turn < 200 && (await waiting()).length; turn += 1) await new Promise((resolve) => { setTimeout(resolve, 5); }); };
  return { calls, journal, notices, settled, spawn, store, tmux, waiting };
}

test("a switch that works leaves the new engine, its history and no journal", async (t) => {
  const { calls, settled, spawn, store, waiting } = await fixture(t);
  await spawn();
  await settled();
  assert.equal(store.get(id).assistant, "claude");
  assert.equal(store.get(id).conversationHistory[0].text, "Ship it");
  assert.deepEqual(calls, []);
  assert.deepEqual(await waiting(), []);
});

test("a new engine that dies at launch gives the agent back to the old one, on its conversation", async (t) => {
  const { calls, notices, settled, spawn, store } = await fixture(t, { outcome: { failed: true, error: "no sign-in" } });
  await spawn();
  await settled();
  const entry = store.get(id);
  assert.equal(entry.assistant, "codex");
  assert.equal(entry.threadId, "thread-1");
  assert.deepEqual(entry.conversationHistory, []);
  assert.equal(entry.contextEvents.at(-1).kind, "switch-failed");
  assert.deepEqual(calls, [["restart", "codex", "thread-1"]]);
  assert.equal(notices[0].reason, "no sign-in");
});

test("a new engine that shows its interface, then stops, gives the agent back too", async (t) => {
  const { calls, settled, spawn, store, tmux } = await fixture(t);
  await spawn();
  setTimeout(() => { tmux.pid = null; }, 20);
  await settled();
  assert.equal(store.get(id).assistant, "codex");
  assert.deepEqual(calls, [["restore", "codex"]]);
});

test("a launch refused before the old engine is touched changes nothing", async (t) => {
  const { calls, spawn, store, waiting } = await fixture(t, { create: async () => { throw new Error("Account refused"); } });
  await assert.rejects(spawn(), /Account refused/);
  assert.deepEqual(store.get(id), before);
  assert.deepEqual(calls, []);
  assert.deepEqual(await waiting(), []);
});

test("a launch that fails once the old engine is stopped starts the old one again", async (t) => {
  const { calls, spawn, store } = await fixture(t, { create: async ({ tmux }) => { tmux.pid = null; throw new Error("spawn failed"); } });
  await assert.rejects(spawn(), /spawn failed/);
  assert.equal(store.get(id).assistant, "codex");
  assert.deepEqual(calls, [["restore", "codex"]]);
});

test("a person who stopped the agent meanwhile is not overruled by the return to the old engine", async (t) => {
  const { calls, settled, spawn, store } = await fixture(t, { outcome: new Promise((resolve) => { setTimeout(() => resolve({ failed: true, error: "x" }), 30); }) });
  await spawn();
  await store.set(id, { ...store.get(id), stopRequestedAt: "now" });
  await settled();
  assert.equal(store.get(id).assistant, "claude");
  assert.deepEqual(calls, []);
});

// The server stops at each step of a switch: what the next start finds, and what it must do.
const cuts = {
  "before the old engine is stopped": { pid: "100", assistant: "codex", calls: [] },
  "after the old engine is stopped, before the new one is recorded": { pid: "200", assistant: "codex", calls: [["restart", "codex", "thread-1"]] },
  "with no terminal left": { pid: null, assistant: "codex", calls: [] },
  "after the new engine is recorded, before its history": { pid: "200", isRecorded: true, assistant: "claude", calls: [], history: "Ship it" },
};
for (const [name, cut] of Object.entries(cuts)) {
  test(`server stopped ${name}`, async (t) => {
    const { calls, journal, store, tmux, waiting } = await fixture(t);
    const record = await journal.begin(id, { metadata: store.get(id), history: [], target: "claude" });
    await journal.planned(record, { conversationHistory: [{ direction: "in", text: "Ship it" }] });
    tmux.pid = cut.pid;
    if (cut.isRecorded) await store.set(id, { ...store.get(id), assistant: "claude", switchedAt: "2026-12-25T10:00:00.000Z" });
    await journal.recover();
    assert.equal(store.get(id).assistant, cut.assistant);
    assert.deepEqual(calls, cut.calls);
    assert.equal(store.get(id).conversationHistory?.[0]?.text, cut.history);
    assert.deepEqual(await waiting(), []);
  });
}

test("server stopped once the switch is complete: nothing is undone", async (t) => {
  const { calls, journal, store } = await fixture(t);
  const record = await journal.begin(id, { metadata: store.get(id), history: [], target: "claude" });
  await store.set(id, { ...store.get(id), assistant: "claude", switchedAt: "later" });
  await journal.committed(record);
  await journal.recover();
  assert.equal(store.get(id).assistant, "claude");
  assert.deepEqual(calls, []);
});
