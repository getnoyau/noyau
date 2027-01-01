// SPDX-License-Identifier: AGPL-3.0-only
// A pause outlives everything that rewrites, replaces or recreates the agent's record, and follows the agents it creates.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AgentArchiveService } from "../agent-archive-service.js";
import { SessionsStore } from "../conversation-history.js";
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
  tmux.acceptTrustPrompt = async () => null;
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
