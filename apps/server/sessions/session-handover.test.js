// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { SessionHandover, switchDetails } from "./session-handover.js";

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

test("a replacing switch records both models, what was carried and its size for the thread card", async () => {
  const records = new Map([["a", { name: "Agent", model: "gpt-5.5", contextEvents: [] }]]);
  const store = { get: (id) => records.get(id), set: async (id, value) => { records.set(id, value); } };
  const tmux = { create: async () => { records.set("a", { ...records.get("a"), model: "claude-opus-5-5" }); return { id: "a" }; } };
  const handover = new SessionHandover({ store, tmux, handover: {}, agentMemory: { capture: async () => {} }, primaryProfileId: "owner" });
  handover.capturedHistory = async () => [];
  await handover.spawn({ sessionId: "a", session: { ...session, assistant: "codex" }, metadata: records.get("a"), target: "claude", prompt: "x".repeat(4000), replace: true, carried: "history" });
  const [event] = records.get("a").contextEvents;
  assert.equal(event.kind, "switch");
  assert.equal(event.from, "codex");
  assert.equal(event.to, "claude");
  assert.equal(event.fromModel, "gpt-5.5");
  assert.equal(event.toModel, "claude-opus-5-5");
  assert.equal(event.carried, "history");
  assert.equal(event.contextTokens, 1000);
});

test("switchDetails leaves out the size when nothing was carried and names the accounts of an account handover", () => {
  assert.deepEqual(switchDetails({ prompt: "No readable history.", carried: "none" }), { carried: "none" });
  assert.deepEqual(switchDetails({ metadata: { claudeAccountId: "work" }, prompt: "abcd", carried: "history", claudeAccountId: null }), { carried: "history", contextTokens: 1, fromAccount: "work", toAccount: null });
});
