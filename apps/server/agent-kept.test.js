// SPDX-License-Identifier: AGPL-3.0-only
// An agent whose CLI is missing, or dies at launch, stays listed with its conversation; an archive carries the history.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentArchiveService, archiveView } from "./agent-archive-service.js";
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

test("deleting an archive deletes its history", async (t) => {
  const { store, archives } = await setup(t);
  await archives.archive(ID, store.get(ID));
  await archives.remove(ID);
  assert.equal(await missing(store.archivedHistoryFile(ID)), true);
});

test("past the limit only the oldest archives without a conversation are dropped", async (t) => {
  const { store, archives } = await setup(t, { maxEntries: 2 });
  const add = async (id, history) => {
    await new Promise((resolve) => setTimeout(resolve, 3));
    await archives.archive(id, { name: id, assistant: "codex", profileId: "p", ...(history ? { conversationHistory: history } : {}) });
  };
  const ids = async () => (await archives.list()).map((item) => item.id);
  await archives.archive(ID, store.get(ID));
  await add("plain-old");
  await add("plain-new");
  assert.deepEqual(await ids(), ["plain-new", ID]);
  await add("talked", HISTORY);
  assert.deepEqual(await ids(), ["talked", ID]);
  // Every older one holds a conversation: the one just archived stays, over the limit.
  await add("plain-last");
  assert.deepEqual(await ids(), ["plain-last", "talked", ID]);
  assert.equal(await missing(store.archivedHistoryFile(ID)), false);
});

test("an agent that cannot sleep is relaunched once its CLI is installed", async (t) => {
  let binary = null;
  const context = await setup(t, { agent: { assistant: "antigravity" }, find: async () => binary });
  const { store, tmux } = context;
  tmux.commands.antigravity = "/nowhere/agy";
  await store.set(ID, { ...store.get(ID), launchError: tmux.missingCliNote("antigravity") });
  const woken = [];
  tmux.wake = async (id) => { woken.push(id); await store.set(id, { ...store.get(id), launchError: null }); };
  assert.equal(await tmux.checkCli(ID), true);
  assert.deepEqual(woken, []);
  binary = process.execPath;
  await Promise.all([tmux.checkCli(ID), tmux.checkCli(ID)]);
  assert.deepEqual(woken, [ID]);
  assert.equal(store.get(ID).launchError, null);
});

for (const [assistant, isAsleep] of [["codex", true], ["antigravity", false]]) {
  test(`a ${assistant} agent restored at boot without its CLI shows why, launching nothing`, async (t) => {
    const context = await setup(t, { agent: { assistant, autoRestore: true } });
    const { store, tmux, calls, live } = context;
    tmux.commands[assistant] = `/nowhere/${assistant}`;
    live.delete(ID);
    assert.equal(await tmux.restoreOne(ID), true);
    const started = calls.filter(([command]) => command === "new-session");
    assert.equal(started.length, 1);
    assert.ok(!started[0].includes(`/nowhere/${assistant}`));
    assert.equal(store.get(ID).launchError.code, "engine_not_installed");
    assert.equal(Boolean(store.get(ID).hibernatedAt), isAsleep);
    assert.deepEqual(await historyOf(store), HISTORY);
  });
}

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

// Archives as they are on a real machine: a pointer to the engine's conversation, no displayed copy.
test("an archive that points at the engine's conversation is never dropped by itself", async (t) => {
  const { archives } = await setup(t, { maxEntries: 1 });
  const add = async (id, entry) => {
    await new Promise((resolve) => setTimeout(resolve, 3));
    await archives.archive(id, { name: id, assistant: "codex", profileId: "p", ...entry });
  };
  await add("codex", { threadId: "t-1" });
  await add("claude", { assistant: "claude", agentSessionId: "s-1" });
  await add("transcript", { transcriptPath: "/nowhere/t.jsonl" });
  await add("antigravity", { assistant: "antigravity", conversationId: "c-1" });
  await add("empty", {});
  await add("last", {});
  assert.deepEqual((await archives.list()).map((item) => item.id), ["last", "antigravity", "transcript", "claude", "codex"]);
});

test("500 archives are written and listed at once, telling a screen nothing of where conversations are", async (t) => {
  const { archives, archiveFile } = await setup(t);
  const entries = Array.from({ length: 500 }, (_, index) => ({ id: `a${index}`, name: `Agent ${index}`, assistant: "claude", profileId: "p", cwd: "/home/alex/projects/shop", agentSessionId: "0b6f3c1e-7a52-4f5e-9d3c-2f1a8b7c6d5e", transcriptPath: `/home/alex/.claude/projects/shop/${index}.jsonl`, settings: { description: "x".repeat(400), conversationId: "c" }, archivedAt: new Date(index * 1000).toISOString() }));
  await fs.writeFile(archiveFile, JSON.stringify(entries));
  const started = performance.now();
  await archives.archive("one-more", { name: "One more", assistant: "claude", profileId: "p", agentSessionId: "s" });
  const listed = (await archives.list({ profileId: "p" })).map(archiveView);
  const took = performance.now() - started;
  t.diagnostic(`501 archives: ${Math.round(took)} ms, ${Math.round((await fs.stat(archiveFile)).size / 1024)} kB written, ${Math.round(JSON.stringify(listed).length / 1024)} kB sent`);
  assert.equal(listed.length, 501);
  assert.ok(listed.every((item) => item.hasConversation && !item.threadId && !item.agentSessionId && !item.transcriptPath && !item.settings));
  assert.ok(took < 2000);
});
