// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TurnHooks, endsWithQuestion } from "./turn-hooks.js";

test("a finished turn is an inbox entry, only a waiting agent rings, one entry and one tag per agent", async () => {
  const feed = [];
  const pushes = [];
  const hooks = new TurnHooks({
    activeDevice: () => "phone",
    notificationIcon: async () => "/icon.svg",
    primaryProfileId: "owner",
    push: { send: async (...args) => { pushes.push(args); return 0; } },
    recordNotification: async (...args) => { feed.push(args); },
    watchingSession: (_profile, session) => session === "open",
  });
  const payload = { title: "Agent ready", body: "Work finished", tag: "same-thread", kind: "done" };
  assert.equal(await hooks.deliver({ ...payload }, "agent", { profileId: "alex" }), 0);
  await hooks.deliver({ ...payload }, "open", { profileId: "alex" });
  assert.equal(feed.length, 1);
  assert.deepEqual(feed[0], ["alex", { kind: "agent", level: "info", title: payload.title, body: payload.body, url: "/?session=agent&profile=alex", group: "agent:agent", target: { kind: "session", id: "agent", state: "done" } }]);
  assert.equal(pushes.length, 0, "a finished turn never rings");
  await hooks.deliver({ ...payload, kind: "waiting", ask: "approval" }, "agent", { profileId: "alex" });
  assert.equal(feed[1][1].level, "action");
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0][0].tag, "agent-agent");
  assert.deepEqual(pushes[0].slice(1), ["alex", "phone", { inFeed: true }]);
});

function hooksWith({ working = () => false, transcriptFile, assistant = "claude" } = {}) {
  const pushes = [];
  const feed = [];
  const store = new Map([["agent", { assistant, name: "Atlas", profileId: "alex" }]]);
  const hooks = new TurnHooks({
    activeDevice: () => "phone",
    agentMemory: { checkpoint: async () => {} },
    agentWorking: async () => working(),
    migrations: new Map(),
    notificationIcon: async () => "/icon.svg",
    primaryProfileId: "owner",
    projectSetup: { onSettle: async () => {} },
    projects: { get: () => null },
    promptTriage: { settleTurnTodos: async () => {} },
    push: { send: async (payload) => { pushes.push(payload); return 1; } },
    recordNotification: async (_profileId, entry) => { feed.push(entry); },
    store: { get: (id) => store.get(id), set: async (id, value) => { store.set(id, value); } },
    transcriptFile,
    watchingSession: () => false,
  }, { doneSettleMs: 30 });
  const report = (event) => hooks.handle({ masterAuthenticated: true, body: { source: assistant, sessionId: "agent", event: { session_id: "s1", ...event } } });
  return { hooks, pushes, feed, report, store };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

test("intermediate turn ends make one inbox entry, after the agent stays idle, without a push", async () => {
  const { pushes, feed, report } = hooksWith();
  for (let index = 0; index < 4; index += 1) {
    const result = await report({ hook_event_name: "Stop", last_assistant_message: `step ${index}` });
    assert.deepEqual(result.body, { sent: false, deferred: true });
  }
  await settle();
  assert.equal(feed.length, 1);
  assert.equal(feed[0].level, "info");
  assert.equal(pushes.length, 0);
});

test("a reply that ends by asking the founder something rings", async () => {
  const { pushes, feed, report } = hooksWith();
  await report({ hook_event_name: "Stop", last_assistant_message: "Built and tested.\n\nShould I deploy it now?" });
  await settle();
  assert.equal(feed[0].level, "action");
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].ask, "question");
  assert.match(pushes[0].body, /deploy/);
});

test("endsWithQuestion looks at the closing paragraph only", () => {
  assert.equal(endsWithQuestion("Why did it fail? The cache was stale.\n\nFixed and pushed."), false);
  assert.equal(endsWithQuestion("Fixed.\n\nDo you want the same change on the phone app?"), true);
  assert.equal(endsWithQuestion("Done.\n\n```js\nif (a?.b) x();\n```"), false);
  assert.equal(endsWithQuestion(""), false);
});

test("no done alert when the agent started working again", async () => {
  const { pushes, report } = hooksWith({ working: () => true });
  await report({ hook_event_name: "Stop", last_assistant_message: "partial" });
  await settle();
  assert.equal(pushes.length, 0);
});

test("a question rings at once and replaces the pending done", async () => {
  const { pushes, report } = hooksWith();
  await report({ hook_event_name: "Stop", last_assistant_message: "done?" });
  const result = await report({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  assert.equal(result.body.sent, true);
  await settle();
  assert.deepEqual(pushes.map((payload) => payload.kind), ["waiting"]);
});

test("an action refused by auto mode asks the owner once, when the turn ends", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-turn-denied-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "transcript.jsonl");
  await fs.writeFile(file, `${JSON.stringify({ type: "user", message: { content: "[Message inter-agent de « Atlas »]:\nDeploy it." } })}\n`);
  const { pushes, feed, report } = hooksWith({ transcriptFile: () => file });
  const denied = await report({ hook_event_name: "PermissionDenied", tool_name: "Bash", reason: "Deploys to production without being asked." });
  assert.deepEqual(denied.body, { sent: false, reason: "denial-recorded" });
  assert.equal(feed.length, 0, "the turn goes on: the agent may find another way");
  await report({ hook_event_name: "Stop", last_assistant_message: "I could not deploy." });
  await settle();
  assert.equal(pushes.length, 1);
  assert.equal(feed[0].level, "action");
  assert.equal(feed[0].target.ask, "question");
  assert.equal(pushes[0].body, "Claude's auto mode blocked Bash: Deploys to production without being asked. To allow it, reply and name the action. I could not deploy.");
  assert.equal((await report({ hook_event_name: "Stop", last_assistant_message: "Done." })).body.reason, "inter-agent", "the next turn starts clean");
  await report({ hook_event_name: "PermissionDenied", tool_name: "Bash", reason: "[No rule named] No rule or reason came with this block." });
  await report({ hook_event_name: "Stop", last_assistant_message: "" });
  await settle();
  assert.equal(pushes[1].body, "Claude's auto mode blocked Bash. To allow it, reply and name the action.");
});

test("a permission prompt already asks for the refused action: the end of the turn does not ask again", async () => {
  const { feed, report } = hooksWith();
  await report({ hook_event_name: "PermissionDenied", tool_name: "Bash", reason: "Risky." });
  await report({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  await report({ hook_event_name: "Stop", last_assistant_message: "Done." });
  await settle();
  assert.deepEqual(feed.map((entry) => entry.target.ask), ["approval", undefined]);
});

for (const assistant of ["claude", "codex"]) {
  test(`${assistant}: turns started by another agent or by Noyau make no entry`, async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-turn-hooks-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, "transcript.jsonl");
    const { feed, report } = hooksWith({ assistant, transcriptFile: () => file });
    const interAgent = "[Message inter-agent de « Atlas »]:\nHere is the report.";
    const append = (text) => fs.appendFile(file, JSON.stringify(assistant === "claude"
      ? { type: "user", message: { content: text } }
      : { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }) + "\n");
    const stop = () => report(assistant === "claude" ? { hook_event_name: "Stop" } : { type: "agent-turn-complete" });

    await append("Please do the work in this new delegated agent.");
    await stop();
    await settle();
    assert.equal(feed.length, 1);
    await append(interAgent);
    await append("<environment_context>background state</environment_context>");
    assert.equal((await stop()).body.reason, "inter-agent");
    await settle();
    assert.equal(feed.length, 1);
    await append(`Please review this quoted request:\n${interAgent}`);
    await stop();
    await settle();
    assert.equal(feed.length, 2);
    // The founder answered on a board: they wait for what follows.
    await append("[Noyau] The founder answered 'Yes' to: Go?");
    await stop();
    await settle();
    assert.equal(feed.length, 3);
    await append("[Mission] Next cycle: check the board.");
    assert.equal((await stop()).body.reason, "inter-agent");
  });
}

test("alerts carry what the agent said or asks, for the toast, the push and the desktop", async () => {
  const feed = [];
  const store = new Map([["agent", { assistant: "claude", name: "Atlas", profileId: "alex" }]]);
  const pushes = [];
  const hooks = new TurnHooks({
    activeDevice: () => "phone",
    agentMemory: { checkpoint: async () => {} },
    agentWorking: async () => false,
    migrations: new Map(),
    notificationIcon: async () => "/icon.svg",
    primaryProfileId: "owner",
    projectSetup: { onSettle: async () => {} },
    projects: { get: () => null },
    promptTriage: { settleTurnTodos: async () => {} },
    push: { send: async (payload) => { pushes.push(payload); return 1; } },
    recordNotification: async (...args) => { feed.push(args[1]); },
    store: { get: (id) => store.get(id), set: async (id, value) => { store.set(id, value); } },
    watchingSession: () => false,
  }, { doneSettleMs: 10 });
  const report = (event) => hooks.handle({ masterAuthenticated: true, body: { source: "claude", sessionId: "agent", event: { session_id: "s1", ...event } } });
  await report({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  assert.deepEqual(feed[0].target, { kind: "session", id: "agent", state: "waiting", ask: "approval", excerpt: "Atlas needs your permission to use Bash" });
  assert.equal(pushes[0].body, "Atlas needs your permission to use Bash");
  await report({ hook_event_name: "Stop", last_assistant_message: "## Done\n\n- Paid in **one tap**: `48 tests` passed.\n\n```js\nx()\n```" });
  assert.equal(store.get("agent").lastAlert.excerpt, "Done Paid in one tap: 48 tests passed.");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(feed[1].target.excerpt, "Done Paid in one tap: 48 tests passed.");
  assert.equal(feed[1].target.ask, undefined);
});

test("after an account switch, only the new session is heard until it has answered once", async () => {
  const { report, store } = hooksWith();
  store.set("agent", { ...store.get("agent"), accountSessionGuard: true, agentSessionId: "new" });
  assert.equal((await report({ session_id: "old", hook_event_name: "Stop" })).body.reason, "previous-session");
  await report({ session_id: "new", hook_event_name: "Stop" });
  await report({ session_id: "after-clear", hook_event_name: "Stop" });
  assert.equal(store.get("agent").agentSessionId, "after-clear");
});

test("an agent whose session was forgotten by a fresh context is heard again", async () => {
  const { report, store } = hooksWith();
  store.set("agent", { ...store.get("agent"), accountSessionGuard: true });
  await report({ session_id: "next-cycle", transcript_path: "/tmp/next-cycle.jsonl", hook_event_name: "Stop" });
  assert.deepEqual([store.get("agent").agentSessionId, store.get("agent").transcriptPath], ["next-cycle", "/tmp/next-cycle.jsonl"]);
});

test("after a compaction Claude gets its memory back; a normal start gets nothing", async () => {
  const store = new Map([["noyau-a", { assistant: "claude", name: "Atlas", profileId: "alex" }]]);
  let isLegacy = false;
  const hooks = new TurnHooks({ agentMemory: { isLegacy: () => isLegacy, refreshed: async (id) => `memory of ${id}` }, migrations: new Map(), store: { get: (id) => store.get(id), set: async (id, value) => { store.set(id, value); } } });
  const start = (source) => hooks.handle({ masterAuthenticated: true, body: { source: "claude", sessionId: "noyau-a", event: { hook_event_name: "SessionStart", source, session_id: "s1" } } });
  assert.equal((await start("compact")).body.additionalContext, "memory of noyau-a");
  assert.equal(store.get("noyau-a").agentSessionId, "s1");
  assert.equal((await start("startup")).body.additionalContext, undefined);
  isLegacy = true;
  assert.equal((await start("compact")).body.additionalContext, undefined);
});
