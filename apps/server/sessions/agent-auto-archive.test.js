// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentArchiveService } from "../agent-archive-service.js";
import { AgentCommunicationService } from "../agent-tools.js";
import { SessionsStore } from "../conversation-history.js";
import { ProfileService } from "../profile-service.js";
import { SessionReaper } from "../session-reaper.js";
import { SessionStore } from "../session-store.js";
import { TmuxController } from "../tmux.js";
import { AgentAutoArchive, autoArchiveDays, lastActivityMs } from "./agent-auto-archive.js";
import { createKeepReason } from "./agent-keep-reasons.js";
import { AgentRevival } from "./agent-revival.js";
import { SessionReset } from "./session-reset.js";

const DAY_MS = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-30T12:00:00Z");
const daysAgo = (days) => new Date(NOW - days * DAY_MS).toISOString();
const conversation = [{ direction: "in", text: "Fix the banner" }, { direction: "out", text: "The banner is fixed and pushed." }];
const finished = (extra = {}) => ({ name: "Worker", assistant: "claude", profileId: "alex", creatorId: "noyau-agent-lead", createdAt: daysAgo(5), agentSessionId: "0b6f3c1e", conversationHistory: conversation, ...extra });

// The real store, archive, closing and rules on disk; only tmux is replaced, by a set of live sessions.
async function harness(t, entries, { sources = {}, settings = {}, dir = null } = {}) {
  const directory = dir || await fs.mkdtemp(path.join(os.tmpdir(), "noyau-auto-archive-"));
  if (!dir) t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SessionsStore(path.join(directory, "sessions.json"));
  await store.load();
  for (const [id, entry] of Object.entries(entries)) await store.set(id, entry);
  const live = new Set(Object.keys(entries));
  const outputAt = new Map();
  let created = 0;
  const tmux = Object.assign(Object.create(TmuxController.prototype), {
    store, outputAt, submitted: [],
    list: async () => [...live].map((id) => ({ ...store.get(id), id, managed: true, activityAt: daysAgo(5), panePid: 100 })),
    exists: async (id) => live.has(id),
    captureVisible: async () => "", captureStyled: async () => "",
    waitReady: async () => true,
    kill: async (id) => { live.delete(id); await store.remove(id); },
    create: async (options) => { const id = `noyau-agent-back-${created += 1}`; live.add(id); await store.set(id, { ...options, createdAt: daysAgo(0) }); return { id }; },
    submitTo: async (id, text) => {
      await tmux.withSubmitLock(id, async () => { await tmux.assertExists(id); await tmux.wakeIfAsleep(id); tmux.submitted.push([id, text]); });
    },
  });
  const archives = new AgentArchiveService({ file: path.join(directory, "agent-archives.json"), histories: store });
  const reset = new SessionReset({ agentArchiveService: archives, agentMemory: { capture: async () => {} }, store, tmux, usage: {} });
  const no = () => false;
  const all = {
    tmux, now: () => NOW, isPinned: no, isScheduled: no, isBusy: no, statusOf: async () => ({ state: "available" }), isWaitedFor: no,
    messagesOf: async () => conversation, hasUnsent: no, isOpen: no, hasBackgroundWork: no, hasUnpushedWork: async () => false, ...sources,
  };
  const keepReason = createKeepReason(all);
  const auto = new AgentAutoArchive({ store, tmux, archives, keepReason, close: (id, options) => reset.archive(id, options), settingOf: (id) => settings[id], now: () => NOW });
  const revival = new AgentRevival({ archives, store, tmux, authorize: () => {} });
  tmux.revive = (id) => revival.revive(id);
  return { directory, store, tmux, live, archives, reset, auto, revival, keepReason, outputAt };
}

test("a finished agent is archived with its conversation and the reason", async (t) => {
  const { auto, archives, live, store } = await harness(t, { "noyau-agent-a": finished() });
  assert.deepEqual(await auto.sweep(), ["noyau-agent-a"]);
  assert.deepEqual([live.size, store.get("noyau-agent-a")], [0, null]);
  const [item] = await archives.list({ profileId: "alex" });
  assert.deepEqual([item.reason, item.inactiveDays, item.hasHistory], ["inactive", 1, true]);
  assert.equal((await store.archivedHistory("noyau-agent-a")).length, 2);
});

test("the delay follows the account's choice, and who created the agent when it is automatic", async (t) => {
  assert.deepEqual([autoArchiveDays({ creatorId: "x" }), autoArchiveDays({}), autoArchiveDays({}, "3"), autoArchiveDays({ creatorId: "x" }, "7"), autoArchiveDays({ creatorId: "x" }, "off"), autoArchiveDays({}, "nonsense")], [1, 7, 3, 7, 0, 7]);
  const { auto, live } = await harness(t, {
    "noyau-agent-person": finished({ creatorId: null }),
    "noyau-agent-off": finished({ profileId: "sam" }),
    "noyau-agent-three": finished({ profileId: "kim", creatorId: null }),
  }, { settings: { sam: "off", kim: "3" } });
  assert.deepEqual(await auto.sweep(), ["noyau-agent-three"]);
  assert.deepEqual([...live], ["noyau-agent-person", "noyau-agent-off"]);
});

test("recent output, a recent turn or a recent creation counts as activity; a sleeping screen does not", async (t) => {
  const entry = finished();
  assert.equal(lastActivityMs(entry, { activityAt: daysAgo(3) }), NOW - 3 * DAY_MS);
  assert.equal(lastActivityMs(entry, {}, (NOW - DAY_MS / 2) / 1000), NOW - DAY_MS / 2);
  assert.equal(lastActivityMs({ ...entry, hibernatedAt: daysAgo(4) }, { activityAt: daysAgo(0) }, NOW / 1000), NOW - 5 * DAY_MS);
  const { auto, outputAt } = await harness(t, { "noyau-agent-a": finished(), "noyau-agent-b": finished({ lastClaudeTurnCompletedAt: daysAgo(0.5) }) });
  outputAt.set("noyau-agent-a", (NOW - 60_000) / 1000);
  assert.deepEqual(await auto.sweep(), []);
});

test("an agent whose last activity is unknown, or in the future, is kept", async (t) => {
  assert.equal(lastActivityMs({}, {}), null);
  assert.equal(lastActivityMs({ createdAt: daysAgo(5), agentStateUpdatedAt: "not a date" }), null);
  const undated = { createdAt: null, hibernatedAt: daysAgo(4) };
  const { auto, live, archives } = await harness(t, {
    "noyau-agent-undated": finished(undated),
    "noyau-agent-unreadable": finished({ ...undated, createdAt: "not a date" }),
    "noyau-agent-future": finished({ lastClaudeTurnCompletedAt: daysAgo(-30) }),
  });
  assert.deepEqual([await auto.sweep(), live.size, await archives.list()], [[], 3, []]);
});

const asks = [{ direction: "in", text: "Fix it" }, { direction: "out", text: "Two ways are possible.\n\nWhich one do you want?" }];
const KEPT = {
  "the core agent": [{ core: true }, {}, "core"],
  "a favourite": [{ favorite: true }, {}, "pinned"],
  "an agent pinned by anyone": [{}, { isPinned: () => true }, "pinned"],
  "a snoozed agent": [{ snoozedUntil: new Date(NOW + DAY_MS).toISOString() }, {}, "snoozed"],
  "a plain terminal": [{ assistant: "shell" }, {}, "terminal"],
  "an autonomous agent": [{ autonomy: { enabled: true, paused: true } }, {}, "autonomous"],
  "a scheduled agent": [{}, { isScheduled: () => true }, "autonomous"],
  "an agent changing engine": [{ migrationState: "summarizing" }, {}, "working"],
  "an agent with subagents at work": [{}, { isBusy: async () => true }, "working"],
  "a working agent": [{}, { statusOf: async () => ({ state: "working" }) }, "working"],
  "an agent at an approval": [{}, { statusOf: async () => ({ state: "waiting" }) }, "waiting"],
  "an agent out of quota": [{}, { statusOf: async () => ({ state: "limited" }) }, "waiting"],
  "a sleeping agent that waited for an answer": [{ hibernatedAt: daysAgo(4), agentState: "waiting" }, {}, "waiting"],
  "an agent whose last reply asks something": [{}, { messagesOf: async () => asks }, "waiting"],
  "an agent with a request in front of the person": [{}, { isWaitedFor: async () => true }, "waiting"],
  "an agent with a background task": [{}, { hasBackgroundWork: async () => true }, "background"],
  "an agent with an unsent text or queued messages": [{}, { hasUnsent: () => true }, "unsent"],
  "an agent with a text left in its terminal": [{}, { styled: "\u001b[0m────\n❯ half a sentence\n────" }, "unsent"],
  "an agent open on a screen": [{}, { isOpen: () => true }, "open"],
  "an agent with unpushed work": [{}, { hasUnpushedWork: async () => true }, "unpushed"],
  "an agent one source cannot answer for": [{}, { hasUnpushedWork: async () => { throw new Error("git timed out"); } }, "unknown"],
};
for (const [who, [extra, { styled, ...sources }, reason]] of Object.entries(KEPT)) {
  test(`never archived: ${who}`, async (t) => {
    const { auto, archives, live, keepReason, tmux, store } = await harness(t, { "noyau-agent-a": finished(extra) }, { sources });
    if (styled) tmux.captureStyled = async () => styled;
    assert.equal(await keepReason({ id: "noyau-agent-a" }, store.get("noyau-agent-a")), reason);
    assert.deepEqual(await auto.sweep(), []);
    assert.deepEqual([[...live], await archives.list()], [["noyau-agent-a"], []]);
  });
}

test("never archived: an agent with a message waiting to be typed, or one that arrives during the checks", async (t) => {
  const { auto, tmux, live } = await harness(t, { "noyau-agent-a": finished() });
  tmux.automaticQueues = new Map([["noyau-agent-a", Promise.resolve()]]);
  assert.deepEqual(await auto.sweep(), []);
  tmux.automaticQueues.clear();
  let finish;
  const sending = tmux.withSubmitLock("noyau-agent-a", () => new Promise((resolve) => { finish = resolve; }));
  assert.deepEqual(await auto.sweep(), []);
  finish(); await sending;
  assert.deepEqual([...live], ["noyau-agent-a"]);
});

test("never archived: an agent whose archive fails, or whose conversation cannot be found; the next pass tries again", async (t) => {
  const { auto, archives, live, store } = await harness(t, { "noyau-agent-a": finished(), "noyau-agent-empty": finished({ agentSessionId: null, conversationHistory: null }) });
  const write = archives.write;
  archives.write = async () => { throw new Error("ENOSPC: no space left on device"); };
  assert.deepEqual(await auto.sweep(), []);
  assert.equal(live.size, 2);
  assert.equal(store.get("noyau-agent-a").name, "Worker");
  archives.write = write;
  assert.deepEqual(await auto.sweep(), ["noyau-agent-a"]);
  assert.deepEqual([...live], ["noyau-agent-empty"]);
});

test("nothing is archived while another machine is in charge", async (t) => {
  const { auto, live } = await harness(t, { "noyau-agent-a": finished() });
  auto.isHeld = () => true;
  assert.deepEqual([await auto.sweep(), live.size], [[], 1]);
});

test("120 agents archived in one pass: one at a time, no conversation lost, no mass loss seen", async (t) => {
  const ids = Array.from({ length: 120 }, (_, index) => `noyau-agent-w${index}`);
  const { auto, archives, store, tmux, live } = await harness(t, Object.fromEntries(ids.map((id) => [id, finished({ name: id, conversationHistory: [{ direction: "out", text: `Work of ${id}.` }] })])));
  const losses = [];
  let clock = 0;
  const reaper = new SessionReaper({ tmux, store, archiveService: archives, now: () => clock, onMassLoss: (lost) => losses.push(lost) });
  await reaper.tick();
  let closing = 0, most = 0;
  const { close } = auto;
  auto.close = async (id, options) => {
    closing += 1; most = Math.max(most, closing);
    try { return await close(id, options); } finally { closing -= 1; }
  };
  const sweeping = auto.sweep();
  while (live.size) { clock += 1000; await reaper.tick(); await new Promise((resolve) => { setImmediate(resolve); }); }
  assert.equal((await sweeping).length, 120);
  clock += 60_000; await reaper.tick();
  assert.deepEqual([most, losses], [1, []]);
  // Read again from the disk, as after a restart.
  const reread = new AgentArchiveService({ file: archives.file, histories: store });
  assert.equal((await reread.list({ profileId: "alex" })).length, 120);
  for (const id of ids) assert.deepEqual((await store.archivedHistory(id)).map((message) => message.text), [`Work of ${id}.`]);
});

test("a message to an agent archived for inactivity brings it back, once, with its conversation", async (t) => {
  const { auto, tmux, archives, live, store } = await harness(t, { "noyau-agent-a": finished({ agentId: "noyau-agent-stable" }) });
  await auto.sweep();
  await Promise.all([tmux.submit("noyau-agent-a", "One more thing"), tmux.submit("noyau-agent-a", "And another")]);
  assert.deepEqual(tmux.submitted.map(([id, text]) => [id, text]).sort(), [["noyau-agent-back-1", "And another"], ["noyau-agent-back-1", "One more thing"]]);
  assert.deepEqual([[...live], await archives.list()], [["noyau-agent-back-1"], []]);
  assert.equal(store.get("noyau-agent-back-1").agentId, "noyau-agent-stable");
  assert.equal(store.get("noyau-agent-back-1").agentSessionId, "0b6f3c1e");
  // The first address keeps working once it is back.
  await tmux.submit("noyau-agent-a", "Later");
  assert.deepEqual(tmux.submitted.at(-1), ["noyau-agent-back-1", "Later"]);
});

test("another agent finds it by name; one that was closed on purpose stays closed", async (t) => {
  const { auto, tmux, store, reset, revival, live } = await harness(t, { "noyau-agent-a": finished({ name: "Painter" }), "noyau-agent-b": finished({ name: "Closed", lastClaudeTurnCompletedAt: daysAgo(0) }) });
  const agents = new AgentCommunicationService({ store, tmux, projects: { get: () => null, all: () => ({}) } });
  agents.revival = revival;
  await auto.sweep();
  await reset.archive("noyau-agent-b");
  const sent = await agents.send("Painter", { message: "Again please", profileId: "alex" });
  assert.match(sent.revived, /"Painter" was archived for inactivity/);
  assert.equal(tmux.submitted[0][0], "noyau-agent-back-1");
  await assert.rejects(agents.send("Closed", { message: "Hello", profileId: "alex" }), /Agent not found|No active agent/);
  await assert.rejects(tmux.submit("noyau-agent-b", "Hello"), /Session not found/);
  await assert.rejects(revival.revive("noyau-agent-back-1", { profileId: "sam" }).then((id) => { if (!id) throw new Error("not theirs"); }), /not theirs/);
  assert.deepEqual([...live], ["noyau-agent-back-1"]);
});

test("the stop command archives like the app, says who closed it, and stops nothing without an archive", async (t) => {
  const { store, tmux, reset, archives, live } = await harness(t, { "noyau-agent-lead": finished({ name: "Lead", creatorId: null }), "noyau-agent-a": finished(), "noyau-agent-b": finished({ name: "Other" }) });
  const agents = new AgentCommunicationService({ store, tmux, projects: { get: () => null, all: () => ({}) } });
  await assert.rejects(agents.stop("noyau-agent-a", { profileId: "alex" }), /Archiving is unavailable/);
  agents.closeAgent = (id, details) => reset.archive(id, details);
  const result = await agents.stop("noyau-agent-a", { profileId: "alex", callerSessionId: "noyau-agent-lead" });
  assert.equal(result.archived, true);
  const [item] = await archives.list();
  assert.deepEqual([item.id, item.reason, item.closedBy, item.hasHistory], ["noyau-agent-a", "closed", "Lead", true]);
  archives.write = async () => { throw new Error("ENOSPC: no space left on device"); };
  await assert.rejects(agents.stop("noyau-agent-b", { profileId: "alex" }), /ENOSPC/);
  assert.deepEqual([...live], ["noyau-agent-lead", "noyau-agent-b"]);
  assert.ok(store.get("noyau-agent-b"));
});

// The server stops at each step of a closing; the files left on disk are what the next start reads.
for (const step of ["before the archive is written", "once the archive is written", "once the stop is requested", "once the session is closed"]) {
  test(`a server stopped ${step} leaves the agent live or archived, never neither nor both`, async (t) => {
    const id = "noyau-agent-a";
    const first = await harness(t, { [id]: finished({ autoRestore: true }) });
    const isWritten = step !== "before the archive is written";
    const isRequested = step === "once the stop is requested" || step === "once the session is closed";
    if (isWritten) await first.archives.archive(id, first.store.get(id), { reason: "inactive", inactiveDays: 1 });
    if (isRequested) await first.store.set(id, { ...first.store.get(id), autoRestore: false, stopRequestedAt: daysAgo(0) });
    const isLive = step !== "once the session is closed";

    const next = await harness(t, {}, { dir: first.directory });
    if (isLive) next.live.add(id);
    next.auto.startedAtMs = Date.now() + 1000;
    next.auto.keepReason = async () => "open";
    await next.auto.sweep();
    const archived = (await next.archives.list()).map((item) => item.id);
    assert.deepEqual({ live: [...next.live], recorded: Object.keys(next.store.all()), archived }, isLive ? { live: [id], recorded: [id], archived: [] } : { live: [], recorded: [], archived: [id] });
    if (isLive) {
      assert.deepEqual([next.store.get(id).autoRestore, next.store.get(id).stopRequestedAt || null], [true, null]);
      next.auto.keepReason = async () => null;
      assert.deepEqual(await next.auto.sweep(), [id], "and it is archived for good at a later pass");
    }
    assert.equal((await next.store.archivedHistory(id)).length, 2);
  });
}

// Data copied from another machine: an archive under the id of an agent that is there, holding another conversation.
const older = [{ direction: "in", text: "An older request" }, { direction: "out", text: "The older answer." }];
const asTexts = (history) => history.map((message) => message.text);
async function withOlderDouble(t, extra = {}, double = {}) {
  const id = "noyau-agent-a";
  const context = await harness(t, { [id]: finished({ agentId: "noyau-agent-stable", ...extra }) });
  await context.archives.archive(id, finished({ agentId: "noyau-agent-stable", conversationHistory: older, ...double }), { reason: "inactive", inactiveDays: 3 });
  context.auto.startedAtMs = Date.now() + 1000;
  context.auto.keepReason = async () => "open";
  return { id, ...context };
}

for (const [what, double] of Object.entries({ "another displayed history": {}, "another engine conversation": { agentSessionId: "9f9f9f9f", conversationHistory: null } })) {
  test(`a live agent and an older archive of the same id with ${what}: both are kept`, async (t) => {
    const { id, auto, archives, store, live, revival, tmux } = await withOlderDouble(t, {}, double);
    await auto.sweep();
    await auto.sweep();
    assert.deepEqual([[...live], asTexts(await store.conversationHistory(store.get(id)))], [[id], asTexts(conversation)]);
    const [kept, ...others] = await archives.list();
    assert.deepEqual([others.length, kept.name, kept.inactiveDays, kept.agentSessionId], [0, "Worker", 3, double.agentSessionId || "0b6f3c1e"]);
    assert.notEqual(kept.id, id);
    if (kept.hasHistory) assert.deepEqual(asTexts(await store.archivedHistory(kept.id)), asTexts(older));
    // Messages still reach the live agent, by each of its ids, and the older one can be restored next to it.
    assert.deepEqual([await revival.find(id), await revival.find("noyau-agent-stable")], [null, null]);
    const back = await archives.restore(kept.id, { tmux });
    assert.notEqual(store.get(back.id).agentId, "noyau-agent-stable");
    if (kept.hasHistory) assert.deepEqual(asTexts(await store.conversationHistory(store.get(back.id))), asTexts(older));
    assert.ok(store.get(id));
  });
}

test("an archived history that cannot be read is set aside with its archive, its content still on disk", async (t) => {
  const { id, auto, archives, store } = await withOlderDouble(t);
  await fs.writeFile(store.archivedHistoryFile(id), "[{ half");
  await auto.sweep();
  const [kept] = await archives.list();
  assert.notEqual(kept.id, id);
  const folder = path.dirname(store.archivedHistoryFile(id));
  const contents = await Promise.all((await fs.readdir(folder)).map((name) => fs.readFile(path.join(folder, name), "utf8")));
  assert.ok(contents.includes("[{ half"));
});

test("a double that cannot be settled does not hold back the other agents", async (t) => {
  const { auto, archives, store } = await withOlderDouble(t);
  await store.set("noyau-agent-b", finished({ name: "Other" }));
  auto.tmux.list = async () => [{ id: "noyau-agent-b", managed: true, activityAt: daysAgo(5) }];
  archives.clearDouble = async () => { throw new Error("EIO: i/o error"); };
  auto.keepReason = async () => null;
  assert.deepEqual(await auto.sweep(), ["noyau-agent-b"]);
});

test("the copy of an interrupted archiving goes, also when the agent worked on since", async (t) => {
  const { id, auto, archives, store } = await withOlderDouble(t, { conversationHistory: [...conversation, ...older] }, { conversationHistory: conversation });
  await auto.sweep();
  assert.deepEqual(await archives.list(), []);
  assert.equal((await store.conversationHistory(store.get(id))).length, 4);
});

test("closing an agent never overwrites an older archive of the same id", async (t) => {
  const { id, reset, archives, store } = await withOlderDouble(t);
  await reset.archive(id);
  const list = await archives.list();
  const texts = await Promise.all(list.map(async (item) => asTexts(await store.archivedHistory(item.id))));
  assert.deepEqual([list.length, list[0].id, texts], [2, id, [asTexts(conversation), asTexts(older)]]);
});

test("a stopped agent whose archive holds another conversation is archived before its record goes", async (t) => {
  const { id, auto, archives, store, live } = await withOlderDouble(t, { autoRestore: false, stopRequestedAt: daysAgo(0) });
  live.delete(id);
  await auto.sweep();
  assert.equal(store.get(id), null);
  const texts = await Promise.all((await archives.list()).map(async (item) => asTexts(await store.archivedHistory(item.id))));
  assert.deepEqual(texts, [asTexts(conversation), asTexts(older)]);
});

test("the account keeps its choice, and an unknown value is the automatic one", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-auto-archive-profile-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const profiles = new ProfileService({ store: new SessionStore(path.join(directory, "profiles.json")), dataDir: directory, primaryTodoFile: path.join(directory, "a.md") });
  await profiles.store.set("alex", { name: "Alex", primary: true, theme: "noyau" });
  await profiles.update("alex", { agentAutoArchive: "3" });
  assert.equal(profiles.get("alex").agentAutoArchive, "3");
  await profiles.update("alex", { name: "Alex B" });
  assert.equal(profiles.get("alex").agentAutoArchive, "3");
  await profiles.update("alex", { agentAutoArchive: "2" });
  assert.equal(profiles.get("alex").agentAutoArchive, "auto");
});
