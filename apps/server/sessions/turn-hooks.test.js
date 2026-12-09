// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TurnHooks } from "./turn-hooks.js";

test("agent alerts appear in the in-app feed even if no device receives a push", async () => {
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
  assert.equal(await hooks.deliver({ ...payload }, "agent", { profileId: "alex" }), 0);
  await hooks.deliver({ ...payload }, "open", { profileId: "alex" });
  assert.equal(feed.length, 2);
  assert.deepEqual(feed[0], ["alex", { kind: "agent", title: payload.title, body: payload.body, url: "/?session=agent&profile=alex", target: { kind: "session", id: "agent", state: "done" } }]);
  assert.equal(pushes.length, 2);
  assert.equal(pushes[0][0].tag, "same-thread");
  assert.deepEqual(pushes[0].slice(1), ["alex", "phone", { inFeed: true }]);
});

function hooksWith({ working = () => false, transcriptFile, assistant = "claude" } = {}) {
  const pushes = [];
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
    recordNotification: async () => {},
    store: { get: (id) => store.get(id), set: async (id, value) => { store.set(id, value); } },
    transcriptFile,
    watchingSession: () => false,
  }, { doneSettleMs: 30 });
  const report = (event) => hooks.handle({ masterAuthenticated: true, body: { source: assistant, sessionId: "agent", event: { session_id: "s1", ...event } } });
  return { hooks, pushes, report };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

test("intermediate turn ends ring once, after the agent stays idle", async () => {
  const { pushes, report } = hooksWith();
  for (let index = 0; index < 4; index += 1) {
    const result = await report({ hook_event_name: "Stop", last_assistant_message: `step ${index}` });
    assert.deepEqual(result.body, { sent: false, deferred: true });
  }
  assert.equal(pushes.length, 0);
  await settle();
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].kind, "done");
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

for (const assistant of ["claude", "codex"]) {
  test(`${assistant}: only explicit inter-agent requests suppress the done alert`, async (t) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-turn-hooks-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, "transcript.jsonl");
    const { pushes, report } = hooksWith({ assistant, transcriptFile: () => file });
    const interAgent = "[Message inter-agent de « Atlas »]:\nHere is the report.";
    const append = (text) => fs.appendFile(file, JSON.stringify(assistant === "claude"
      ? { type: "user", message: { content: text } }
      : { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } }) + "\n");
    const stop = () => report(assistant === "claude" ? { hook_event_name: "Stop" } : { type: "agent-turn-complete" });

    await append("Please do the work in this new delegated agent.");
    await stop();
    await settle();
    assert.equal(pushes.length, 1);
    await append(interAgent);
    await append("<environment_context>background state</environment_context>");
    assert.equal((await stop()).body.reason, "inter-agent");
    await settle();
    assert.equal(pushes.length, 1);
    await append(`Please review this quoted request:\n${interAgent}`);
    await stop();
    await settle();
    assert.equal(pushes.length, 2);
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
  assert.deepEqual(feed[0].target, { kind: "session", id: "agent", state: "waiting", ask: "approval", excerpt: "Claude needs your permission to use Bash" });
  assert.equal(pushes[0].body, "Claude needs your permission to use Bash");
  await report({ hook_event_name: "Stop", last_assistant_message: "## Done\n\n- Paid in **one tap**: `48 tests` passed.\n\n```js\nx()\n```" });
  assert.equal(store.get("agent").lastAlert.excerpt, "Done Paid in one tap: 48 tests passed.");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(feed[1].target.excerpt, "Done Paid in one tap: 48 tests passed.");
  assert.equal(feed[1].target.ask, undefined);
});
