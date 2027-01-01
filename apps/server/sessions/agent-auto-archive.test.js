// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentArchiveService } from "../agent-archive-service.js";
import { SessionsStore } from "../conversation-history.js";
import { TmuxController } from "../tmux.js";
import { AgentAutoArchive, lastActivityMs } from "./agent-auto-archive.js";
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
