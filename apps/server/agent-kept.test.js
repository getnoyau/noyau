// SPDX-License-Identifier: AGPL-3.0-only
// An agent whose CLI is missing, or dies at launch, stays listed with its conversation; an archive carries the history.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentArchiveService } from "./agent-archive-service.js";
import { SessionsStore } from "./conversation-history.js";
import { SessionReaper } from "./session-reaper.js";
import { TmuxController } from "./tmux.js";

const HISTORY = [{ role: "user", text: "Build the page." }, { role: "assistant", text: "Done." }];
const ID = "noyau-agent-kept";

async function setup(t, { agent = {}, find = async () => null, maxEntries } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nk-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new SessionsStore(path.join(root, "sessions.json"), { log: {} });
  await store.load();
  await store.set(ID, { name: "Kept", assistant: "codex", cwd: root, profileId: "p", conversationHistory: HISTORY, ...agent });
  const tmux = new TmuxController({ store, workspaceRoot: root, codexBinary: "/nowhere/codex", launchRoot: path.join(root, "launch") });
  tmux.findCli = find;
  tmux.launchPollMs = 2;
  tmux.launchWindowMs = 40;
  const calls = [];
  const live = new Set([ID]);
  tmux.run = async (args) => {
    calls.push(args);
    if (args[0] === "has-session" && !live.has(args[2].slice(1))) throw new Error("can't find session");
    if (args[0] === "new-session") live.add(args[args.indexOf("-s") + 1]);
    return { stdout: "" };
  };
  tmux.sessionEnv = () => [];
  const archiveFile = path.join(root, "agent-archives.json");
  const archives = new AgentArchiveService({ file: archiveFile, histories: store, ...(maxEntries ? { maxEntries } : {}) });
  return { root, store, tmux, calls, live, archives, archiveFile };
}

const historyOf = (store, id = ID) => store.conversationHistory(store.get(id));
const missing = (file) => fs.access(file).then(() => false, () => true);

// A real CLI in place of the missing one, so that a launch goes through.
const found = async () => process.execPath;

function reaper({ store, tmux, live, archives }) {
  let now = 1_000;
  const instance = new SessionReaper({ tmux: Object.assign(tmux, { list: async () => [...live].map((id) => ({ id })), keepServer: async () => false }), store, archiveService: archives, graceMs: 10, now: () => now });
  return { instance, later: () => { now += 100; } };
}

test("waking an agent whose CLI is missing launches nothing and keeps it asleep with its history", async (t) => {
  const context = await setup(t, { agent: { hibernatedAt: "2026-01-01T00:00:00.000Z" } });
  const { store, tmux, calls } = context;
  await assert.rejects(tmux.restartAgent({ id: ID, assistant: "codex", cwd: context.root }), { publicCode: "engine_not_installed", message: "Codex is not installed on this computer." });
  assert.equal(calls.filter(([command]) => command === "respawn-pane").length, 0);
  assert.equal(store.get(ID).hibernatedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(store.get(ID).launchError.code, "engine_not_installed");
  assert.deepEqual(await historyOf(store), HISTORY);
});

test("a sleeping agent says its CLI is missing when opened, and stops once the CLI is there", async (t) => {
  const context = await setup(t, { agent: { hibernatedAt: "2026-01-01T00:00:00.000Z" } });
  assert.equal(await context.tmux.checkCli(ID), true);
  const note = context.store.get(ID).launchError;
  await context.tmux.checkCli(ID);
  assert.equal(context.store.get(ID).launchError, note);
  context.tmux.findCli = found;
  assert.equal(await context.tmux.checkCli(ID), false);
  assert.equal(context.store.get(ID).launchError, null);
});

test("a CLI that dies right after a relaunch leaves the agent listed with its error and its history", async (t) => {
  const context = await setup(t, { find: found });
  const { store, tmux, live } = context;
  tmux.respawnAgent = async () => { live.delete(ID); };
  await tmux.restartAgent({ id: ID, assistant: "codex" });
  assert.equal((await tmux.launchOutcome(ID)).failed, true);
  assert.equal(store.get(ID).launchError.engine, "codex");
  assert.equal(live.has(ID), true);
  assert.deepEqual(await historyOf(store), HISTORY);
});

test("the reaper does not archive an agent that had not run yet", async (t) => {
  const context = await setup(t);
  const { store, tmux, live } = context;
  const { instance, later } = reaper(context);
  await instance.tick();
  tmux.unready = new Map([[ID, 1_000]]);
  live.delete(ID);
  await instance.tick();
  later();
  assert.deepEqual(await instance.tick(), []);
  assert.equal(store.get(ID).launchError.engine, "codex");
  assert.deepEqual(await context.archives.list(), []);
  assert.deepEqual(await historyOf(store), HISTORY);
});

test("the screen of a sleeping agent killed from outside is put back, not archived", async (t) => {
  const context = await setup(t, { agent: { hibernatedAt: "2026-01-01T00:00:00.000Z" } });
  const { store, live, calls } = context;
  const { instance, later } = reaper(context);
  await instance.tick();
  live.delete(ID);
  await instance.tick();
  later();
  assert.deepEqual(await instance.tick(), []);
  assert.ok(store.get(ID));
  assert.ok(calls.some(([command]) => command === "new-session"));
  assert.deepEqual(await context.archives.list(), []);
});

test("an archived agent comes back with the same messages", async (t) => {
  const { store, archives } = await setup(t);
  await archives.archive(ID, store.get(ID));
  await store.remove(ID);
  let asked;
  const session = await archives.restore(ID, { tmux: { store, create: async (options) => { asked = options; await store.set("noyau-agent-back", { name: options.name, assistant: options.assistant }); return { id: "noyau-agent-back" }; } } });
  assert.equal(asked.keepIfCliMissing, true);
  assert.deepEqual(await historyOf(store, session.id), HISTORY);
  assert.equal(await missing(store.archivedHistoryFile(ID)), true);
});

test("an archive that cannot be written deletes nothing", async (t) => {
  const context = await setup(t);
  const { store, live, archiveFile, archives } = context;
  await archives.list();
  await fs.mkdir(path.join(archiveFile, "in-the-way"), { recursive: true });
  const { instance, later } = reaper(context);
  await instance.tick();
  live.delete(ID);
  await instance.tick();
  later();
  assert.deepEqual(await instance.tick(), []);
  assert.deepEqual(await historyOf(store), HISTORY);
});

test("trimming or deleting an archive deletes its history", async (t) => {
  const { store, archives } = await setup(t, { maxEntries: 1 });
  await archives.archive(ID, store.get(ID));
  await store.set("noyau-agent-next", { name: "Next", assistant: "codex", profileId: "p", conversationHistory: HISTORY });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await archives.archive("noyau-agent-next", store.get("noyau-agent-next"));
  assert.equal(await missing(store.archivedHistoryFile(ID)), true);
  assert.equal(await missing(store.archivedHistoryFile("noyau-agent-next")), false);
  await archives.remove("noyau-agent-next");
  assert.equal(await missing(store.archivedHistoryFile("noyau-agent-next")), true);
});

test("a history that cannot be copied closes nothing", async (t) => {
  const context = await setup(t);
  const { store, live, archives } = context;
  await fs.mkdir(path.join(store.historyDir, `archived-${ID}.json`, "in-the-way"), { recursive: true });
  const { instance, later } = reaper(context);
  await instance.tick();
  live.delete(ID);
  await instance.tick();
  later();
  assert.deepEqual(await instance.tick(), []);
  assert.deepEqual(await archives.list(), []);
  assert.deepEqual(await historyOf(store), HISTORY);
});
