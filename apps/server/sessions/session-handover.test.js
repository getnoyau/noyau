// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SessionHandover } from "./session-handover.js";

const session = { id: "a", assistant: "antigravity", cwd: "/repo" };

test("the handover prompt carries the goal set with /goal", async () => {
  const handover = new SessionHandover({ handover: { prompt: async () => "History." } });
  const { prompt } = await handover.prompt({ session, metadata: { assistant: "antigravity", goal: { objective: "ship 0.292" } }, target: "claude" });
  assert.match(prompt, /^History\.\n\nActive goal .*: ship 0\.292\nKeep working/);
  const empty = new SessionHandover({ handover: { prompt: async () => null } });
  assert.match((await empty.prompt({ session, metadata: { goal: { objective: "ship 0.292" } }, target: "codex" })).prompt, /ship 0\.292/);
  assert.equal((await handover.prompt({ session, metadata: {}, target: "claude" })).prompt, "History.");
});

test("the new session keeps the goal for later switches", async () => {
  const records = new Map([["a", { name: "Agent", goal: { objective: "ship 0.292", at: "2026-12-04T10:00:00.000Z" } }]]);
  const store = { get: (id) => records.get(id), set: async (id, value) => { records.set(id, value); } };
  const tmux = { create: async () => { records.set("b", {}); return { id: "b" }; } };
  const handover = new SessionHandover({ store, tmux, handover: {}, primaryProfileId: "owner" });
  const created = await handover.spawn({ sessionId: "a", session, metadata: records.get("a"), target: "claude", prompt: "x" });
  assert.deepEqual(created.goal, { objective: "ship 0.292", at: "2026-12-04T10:00:00.000Z" });
});

test("the handover prompt tells a named agent its own Noyau identity so it does not message itself", async () => {
  const handover = new SessionHandover({ handover: { prompt: async () => "History." } });
  const { prompt } = await handover.prompt({
    session: { id: "noyau-claude-1", assistant: "claude", cwd: "/repo" },
    metadata: { name: "Atlas", agentId: "noyau-agent-atlas", assistant: "claude" },
    target: "codex",
  });
  assert.match(prompt, /you ARE "Atlas" \(stable ID: noyau-agent-atlas\)/);
  assert.match(prompt, /do NOT message "Atlas"/);
});
