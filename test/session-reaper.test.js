// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SessionReaper } from "../apps/server/session-reaper.js";

function harness({ entries, live, migrating = () => false }) {
  const state = new Map(Object.entries(entries));
  let clock = 1_000;
  const reaper = new SessionReaper({
    tmux: { list: async () => live().map((id) => ({ id })) },
    store: { get: (id) => state.get(id) || null, remove: async (id) => state.delete(id) },
    isMigrating: migrating,
    graceMs: 20_000,
    now: () => clock,
  });
  return { reaper, state, advance: (ms) => { clock += ms; } };
}

test("an agent that exits on its own is removed after the grace delay", async () => {
  let live = ["noyau-claude-1"];
  const { reaper, state, advance } = harness({ entries: { "noyau-claude-1": { autoRestore: true } }, live: () => live });

  assert.deepEqual(await reaper.tick(), []);
  live = [];
  assert.deepEqual(await reaper.tick(), []);
  advance(21_000);
  assert.deepEqual(await reaper.tick(), ["noyau-claude-1"]);
  assert.equal(state.has("noyau-claude-1"), false);
});

test("a switch or permission restart never removes the agent", async () => {
  let live = ["noyau-codex-1", "noyau-codex-2"];
  const { reaper, state, advance } = harness({
    entries: { "noyau-codex-1": { migrationState: "summarizing" }, "noyau-codex-2": { permissionRestartPending: true } },
    live: () => live,
    migrating: (id) => id === "noyau-codex-1",
  });

  await reaper.tick();
  live = [];
  await reaper.tick();
  advance(60_000);
  assert.deepEqual(await reaper.tick(), []);
  assert.equal(state.size, 2);
});

test("agents never seen alive survive so a reboot can restore them", async () => {
  const { reaper, state, advance } = harness({ entries: { "noyau-claude-9": { autoRestore: true } }, live: () => [] });

  await reaper.tick();
  advance(120_000);
  assert.deepEqual(await reaper.tick(), []);
  assert.equal(state.size, 1);
});

test("a tmux failure never removes anything", async () => {
  const reaper = new SessionReaper({
    tmux: { list: async () => { throw new Error("no server running"); } },
    store: { get: () => ({}), remove: async () => { throw new Error("should not remove"); } },
  });
  assert.deepEqual(await reaper.tick(), []);
});

test("a tmux server loss keeps every agent and asks for a restore", async () => {
  let live = ["noyau-claude-1", "noyau-claude-2", "noyau-codex-3", "noyau-agent-4"];
  const lost = [];
  const state = new Map(live.map((id) => [id, { autoRestore: true }]));
  let clock = 1_000;
  const reaper = new SessionReaper({
    tmux: { list: async () => live.map((id) => ({ id })) },
    store: { get: (id) => state.get(id) || null, remove: async (id) => state.delete(id) },
    now: () => clock,
    onMassLoss: (ids) => lost.push(...ids),
  });

  await reaper.tick();
  live = ["noyau-agent-4"];
  assert.deepEqual(await reaper.tick(), []);
  clock += 60_000;
  assert.deepEqual(await reaper.tick(), []);
  assert.equal(state.size, 4);
  assert.deepEqual(lost.sort(), ["noyau-claude-1", "noyau-claude-2", "noyau-codex-3"]);
});

test("the core agent is relaunched, never archived, when its process dies", async () => {
  let live = ["noyau-agent-core"];
  const lost = [];
  const state = new Map([["noyau-agent-core", { core: true, autoRestore: true }]]);
  let clock = 1_000;
  const reaper = new SessionReaper({
    tmux: { list: async () => live.map((id) => ({ id })) },
    store: { get: (id) => state.get(id) || null, remove: async (id) => state.delete(id) },
    archiveService: { archive: async () => { throw new Error("should not archive"); } },
    onCoreLost: (id) => lost.push(id),
    now: () => clock,
  });

  await reaper.tick();
  live = [];
  await reaper.tick();
  clock += 21_000;
  assert.deepEqual(await reaper.tick(), []);
  assert.deepEqual(lost, ["noyau-agent-core"]);
  assert.equal(state.has("noyau-agent-core"), true);
});

test("an agent whose archive cannot be written stays listed until the archive succeeds", async () => {
  let live = ["noyau-claude-1"], isDiskFull = true;
  const { reaper, state, advance } = harness({ entries: { "noyau-claude-1": { autoRestore: true } }, live: () => live });
  reaper.archiveService = { archive: async () => { if (isDiskFull) throw new Error("ENOSPC"); } };
  await reaper.tick();
  live = [];
  await reaper.tick();
  advance(21_000);
  assert.deepEqual(await reaper.tick(), []);
  assert.equal(state.has("noyau-claude-1"), true);
  isDiskFull = false;
  advance(21_000);
  assert.deepEqual(await reaper.tick(), ["noyau-claude-1"]);
});
