// SPDX-License-Identifier: AGPL-3.0-only
// A pause outlives everything that rewrites, replaces or recreates the agent's record, and follows the agents it creates.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AgentArchiveService } from "../agent-archive-service.js";
import { SessionsStore } from "../conversation-history.js";
import { replaceContext, restoreContext } from "../fresh-start.js";
import { SessionHandover } from "../sessions/session-handover.js";
import { SessionReset } from "../sessions/session-reset.js";
import { TmuxController } from "../tmux.js";
import { ScreenControl } from "./manager.js";
import { screenOffAgents, storePauses } from "./pause.js";
import { screenPermission } from "./permission.js";

const ID = "noyau-agent-stopped-01";
const HISTORY = [{ direction: "in", kind: "founder", text: "Build the page.", at: "2026-12-29T10:00:00.000Z" }, { direction: "out", text: "Done.", at: "2026-12-29T10:01:00.000Z" }];

async function setup(t, { agent = {} } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nk-pause-"));
  const store = new SessionsStore(path.join(root, "sessions.json"), { log: {} });
  await store.load();
  await store.set(ID, { name: "Atlas", assistant: "codex", cwd: root, profileId: "p", screenControl: true, conversationHistory: HISTORY, ...agent });
  const tmux = new TmuxController({ store, workspaceRoot: root, codexBinary: process.execPath, launchRoot: path.join(root, "launch") });
  tmux.findCli = async () => process.execPath;
  tmux.launchPollMs = 2;
  tmux.launchWindowMs = 10;
  const live = new Set([ID]);
  const hooks = { onSpawn: async () => {} };
  tmux.run = async (args) => {
    if (args[0] === "has-session" && !live.has(args[2].slice(1))) throw new Error("can't find session");
    if (args[0] === "new-session") live.add(args[args.indexOf("-s") + 1]);
    if (args[0] === "new-session" || args[0] === "respawn-pane") await hooks.onSpawn();
    return { stdout: "" };
  };
  tmux.sessionEnv = () => [];
  const pauses = storePauses(store);
  const screen = new ScreenControl({
    dataDir: root, pauses, presenceCheckMs: 0, canRequest: (id) => store.get(id)?.screenControl !== false,
    // "All my agents": every agent of the owner may, unless turned off.
    isEnabled: (id) => Boolean(screenPermission(store.get(id), null, "p", { allAgents: true })),
  });
  const archives = new AgentArchiveService({ file: path.join(root, "agent-archives.json"), histories: store });
  t.after(async () => { clearInterval(screen.sweeper); await store.queue; await fs.rm(root, { recursive: true, force: true }); });
  const stop = () => screen.stop(ID);
  const create = (options = {}) => tmux.create({ name: "Child", assistant: "codex", cwd: root, profileId: "p", ...options });
  return { root, store, tmux, live, hooks, screen, archives, stop, create };
}

const refused = (screen, id) => assert.throws(() => screen.assertEnabled(id), /stopped you/);

test("an ordinary write of the record can neither lift nor bring back a pause", async (t) => {
  const { store, screen, stop } = await setup(t);
  const before = store.get(ID);
  await stop();
  const paused = store.get(ID);
  await store.set(ID, { ...before, name: "Renamed" });
  refused(screen, ID);
  assert.equal(store.get(ID).name, "Renamed");
  await screen.resume(ID);
  await store.set(ID, paused);
  await store.setMany([[ID, paused]]);
  assert.equal(screen.isPaused(ID), false);
});

test("the child of a paused agent is refused as soon as it exists, whether the Stop came before or while it started", async (t) => {
  const { store, screen, stop, create, hooks } = await setup(t);
  // While it starts: the Stop falls between the launch and the first write of its record.
  hooks.onSpawn = () => stop();
  const during = await create({ creatorId: ID });
  refused(screen, during.id);
  hooks.onSpawn = async () => {};
  const after = await create({ creatorId: ID });
  refused(screen, after.id);
  assert.deepEqual(store.get(after.id).screenPaused.by, ID);
});

test("a Stop pauses the agents it had already created, and theirs; letting it continue lifts them, not the other agents", async (t) => {
  const { store, screen, stop, create } = await setup(t);
  const child = await create({ creatorId: ID });
  const grandchild = await create({ creatorId: child.id });
  const worker = await create({ missionParent: ID });
  const stranger = await create();
  await screen.acquire(stranger.id).catch(() => {});
  await stop();
  for (const id of [child.id, grandchild.id, worker.id]) refused(screen, id);
  assert.equal(screen.isPaused(stranger.id), false);
  assert.equal(screenOffAgents(store.all(), "p").find((item) => item.sessionId === child.id).byName, "Atlas");
  await screen.resume(ID);
  for (const id of [ID, child.id, grandchild.id, worker.id]) assert.equal(screen.isPaused(id), false, id);
});

test("an engine or account switch keeps a pause pressed before or during it", async (t) => {
  for (const moment of ["before", "during"]) {
    const { store, screen, stop, tmux, hooks } = await setup(t);
    const handover = new SessionHandover({ agentMap: null, agentMemory: { capture: async () => {} }, context: null, handover: null, journal: null, store, tmux, codexHome: () => null, primaryProfileId: "p" });
    handover.goal = async () => null;
    handover.capturedHistory = async () => HISTORY;
    if (moment === "before") await stop();
    else hooks.onSpawn = () => stop();
    await handover.spawn({ sessionId: ID, session: { id: ID, assistant: "codex", name: "Atlas", cwd: store.get(ID).cwd }, metadata: store.get(ID), target: "codex", prompt: "Go on", replace: true });
    refused(screen, ID);
    hooks.onSpawn = async () => {};
    const moved = await handover.spawn({ sessionId: ID, session: { id: ID, assistant: "codex", name: "Atlas", cwd: store.get(ID).cwd }, metadata: store.get(ID), target: "codex", prompt: "Go on" });
    refused(screen, moved.id);
  }
});

test("/fresh, rewind and a review's restore keep a pause pressed while they wait", async (t) => {
  const { store, screen, stop } = await setup(t);
  const sent = [];
  const fake = { restartAgent: async () => { await stop(); }, capture: async () => "", submit: async (_id, text) => { sent.push(text); } };
  // replaceContext is what /fresh, "Edit from here" and mission cycles go through.
  const { delivered } = await replaceContext({ id: ID, tmux: fake, store, messages: HISTORY, paneState: () => "available", buildPrompt: () => "again", wait: async () => {} });
  await delivered;
  refused(screen, ID);
  await screen.resume(ID);
  await restoreContext({ id: ID, tmux: fake, store, parked: { history: HISTORY, thread: null, assistant: "codex", model: null } });
  refused(screen, ID);
  assert.deepEqual(sent, ["again"]);
});

test("clearing the conversation keeps a pause pressed while it runs", async (t) => {
  const { store, screen, stop } = await setup(t);
  const reset = new SessionReset({
    agentMemory: { clearContext: async () => { await stop(); } }, conversationResponses: new Map(), historyFolders: () => ({ roots: [] }),
    interruptSession: async () => {}, store, tmux: { list: async () => [], capture: async () => "", restartAgent: async () => {}, clearHistory: async () => {} },
    usage: { discoverClaudeTranscript: async () => null }, agentArchiveService: null, agentMap: null, handover: null, subagentReader: null, todosView: null,
  });
  reset.emptyHistoryFiles = async () => {};
  await reset.clearConversation(ID);
  refused(screen, ID);
});

test("archived then restored, an agent is still paused, also when the Stop fell during the archive", async (t) => {
  for (const moment of ["before", "during"]) {
    const { store, tmux, screen, stop, archives, live } = await setup(t);
    if (moment === "before") await stop();
    await archives.archive(ID, store.get(ID));
    if (moment === "during") await stop();
    live.delete(ID);
    await store.remove(ID);
    await archives.queue;
    const session = await archives.restore(ID, { tmux });
    refused(screen, session.id);
  }
});

test("turned off stays off through an archive", async (t) => {
  const { store, tmux, archives } = await setup(t, { agent: { screenControl: false } });
  await archives.archive(ID, store.get(ID));
  await store.remove(ID);
  const session = await archives.restore(ID, { tmux });
  assert.equal(store.get(session.id).screenControl, false);
});

test("a Stop the disk refuses still holds, the person is told, and it is saved at the next try", async (t) => {
  const { store, screen, stop } = await setup(t);
  const persist = store.persist.bind(store);
  store.persist = async () => { throw new Error("disk full"); };
  await stop();
  refused(screen, ID);
  assert.equal(screen.unsaved.has(ID), true);
  store.persist = persist;
  screen.sweep();
  await store.queue;
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal(screen.unsaved.has(ID), false);
});

test("after a switch that gave the agent a new id, letting it continue still lifts the agents its Stop paused", async (t) => {
  const { store, screen, stop, create, tmux } = await setup(t);
  const child = await create({ creatorId: ID });
  await stop();
  const handover = new SessionHandover({ agentMap: null, agentMemory: { capture: async () => {} }, context: null, handover: null, journal: null, store, tmux, codexHome: () => null, primaryProfileId: "p" });
  handover.goal = async () => null;
  const moved = await handover.spawn({ sessionId: ID, session: { id: ID, assistant: "codex", name: "Atlas", cwd: store.get(ID).cwd }, metadata: store.get(ID), target: "codex", prompt: "Go on" });
  assert.notEqual(moved.id, ID);
  refused(screen, moved.id);
  await screen.resume(moved.id);
  assert.equal(screen.isPaused(moved.id), false);
  assert.equal(screen.isPaused(child.id), false);
});

test("a lifted pause the disk refuses does not keep the other agents of the Stop paused", async (t) => {
  const { store, screen, stop, create } = await setup(t);
  const first = await create({ creatorId: ID });
  const second = await create({ creatorId: ID });
  await stop();
  store.persist = async () => { throw new Error("disk full"); };
  await screen.resume(ID);
  for (const id of [ID, first.id, second.id]) assert.equal(screen.isPaused(id), false, id);
  delete store.persist;
});
