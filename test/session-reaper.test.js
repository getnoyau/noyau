// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { TmuxController } from "../apps/server/tmux.js";
import { hasTmux } from "../apps/server/test-support/real-server.js";
import { SessionReaper } from "../apps/server/session-reaper.js";
import { shortTmpDir } from "../apps/server/test-support/short-tmp.js";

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

test("a server still answering while it goes down is recognized as crashed on a later tick", async () => {
  let live = ["noyau-claude-1"], isGone = false;
  const lost = [];
  const { reaper, state, advance } = harness({ entries: { "noyau-claude-1": { autoRestore: true } }, live: () => live });
  Object.assign(reaper.tmux, { keepServer: async () => true, isServerGone: async () => isGone });
  reaper.onMassLoss = (ids) => lost.push(...ids);
  await reaper.tick();
  live = [];
  assert.deepEqual(await reaper.tick(), []);
  assert.deepEqual(lost, []);
  isGone = true;
  advance(21_000);
  assert.deepEqual(await reaper.tick(), []);
  assert.deepEqual(lost, ["noyau-claude-1"]);
  assert.equal(state.has("noyau-claude-1"), true);
});

test("every way tmux reports a lost server counts as a crash, other errors do not", async () => {
  const controller = (stderr) => Object.assign(new TmuxController({ store: { get: () => null, all: () => ({}) }, workspaceRoot: os.tmpdir() }), {
    run: async () => { throw Object.assign(new Error("tmux failed"), { stderr }); },
    cachedRead: (_key, read) => read(),
  });
  for (const stderr of ["no server running on /tmp/s", "error connecting to /tmp/s (No such file or directory)", "server exited unexpectedly", "lost server"]) {
    assert.equal(await controller(stderr).isServerGone(), true, stderr);
    assert.deepEqual(await controller(stderr).list(), [], stderr);
  }
  assert.equal(await controller("unknown option: exit-empty").isServerGone(), false);
  await assert.rejects(controller("unknown option").list());
});

test("a lone agent is restored after a tmux crash, and removed when it quits by itself", { skip: !hasTmux }, async (t) => {
  const dir = await shortTmpDir("noyau-reaper-");
  const socket = path.join(dir, "tmux.sock"), id = "noyau-claude-1", { TMUX: _outer, ...env } = process.env;
  // Always this test's own socket: never the machine's tmux.
  const run = (args) => promisify(execFile)("tmux", ["-S", socket, ...args], { env });
  t.after(async () => { await run(["kill-server"]).catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); });
  const state = new Map(), lost = [];
  let clock = 1_000;
  const store = { get: (key) => state.get(key) || null, all: () => Object.fromEntries(state), remove: async (key) => state.delete(key) };
  const tmux = new TmuxController({ store, workspaceRoot: dir });
  tmux.run = run;
  tmux.cachedRead = (_key, read) => read();
  const reaper = new SessionReaper({ tmux, store, graceMs: 20_000, now: () => clock, onMassLoss: async (ids) => { lost.push(...ids); } });
  const launch = async () => { state.set(id, { autoRestore: true }); await run(["-f", "/dev/null", "new-session", "-d", "-s", id, "sleep", "60"]); await reaper.tick(); };

  await launch();
  await run(["kill-server"]);
  // The server may need a moment to go down: the clock stands still, so only a recognized crash can end this wait.
  for (let attempt = 0; attempt < 50 && !lost.length; attempt += 1) {
    assert.deepEqual(await reaper.tick(), []);
    if (!lost.length) await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.deepEqual(lost, [id], "crash: a restore is asked for");
  assert.equal(state.has(id), true);

  await launch();
  await run(["kill-session", "-t", id]);
  await reaper.tick();
  clock += 21_000;
  assert.deepEqual(await reaper.tick(), [id]);
  assert.deepEqual(lost, [id], "quit by itself: nothing to restore");
});
