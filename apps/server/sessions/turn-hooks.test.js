// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { TurnHooks } from "./turn-hooks.js";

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

test("a question rings at once and replaces the pending done", async () => {
  const { pushes, report } = hooksWith();
  await report({ hook_event_name: "Stop", last_assistant_message: "done?" });
  const result = await report({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission to use Bash" });
  assert.equal(result.body.sent, true);
  await settle();
  assert.deepEqual(pushes.map((payload) => payload.kind), ["waiting"]);
});
