// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeAutoSwitch } from "./claude-auto-switch.js";

const now = Date.parse("2026-01-01T12:00:00Z");
const quota = (hour, week) => ({ source: "usage-live", updatedAt: new Date(now).toISOString(), fiveHour: { remainingPercent: hour, resetsAt: new Date(now + 3600000).toISOString() }, sevenDay: { remainingPercent: week, resetsAt: new Date(now + 86400000).toISOString() } });
function fixture() {
  const state = { meta: { profileId: "owner", assistant: "claude", agentState: "available", lastClaudeTurnCompletedAt: new Date(now - 1000).toISOString() }, clients: false, pending: false, blocked: false, calls: [], accounts: [
    { id: "primary", connected: true, identity: "identity-a", quota: quota(0, 20) },
    { id: "second", connected: true, identity: "identity-b", quota: quota(80, 90) },
  ] };
  const registry = { checkedAt: new Date(now).toISOString(), snapshot: () => state.accounts, key: (id) => id, store: { get: (id) => state.accounts.find((a) => a.id === id)?.quota }, accounts: { inspect: async (id) => { const a = state.accounts.find((x) => x.id === (id || "primary")); return { connected: a?.connected, identity: a?.identity }; } } };
  const handover = { switch: async (args) => { const blocked = await args.extraBlocker(); if (blocked) throw new Error(blocked); state.calls.push(args.targetAccountId); } };
  const service = new ClaudeAutoSwitch({ registry, listSessions: async () => [{ id: "agent", assistant: "claude", managed: true }], metadata: () => state.meta, primaryProfileId: "owner", hasClients: () => state.clients, hasPending: () => state.pending, blocker: async () => state.blocked ? "blocked" : null, withLock: async (_id, callback) => callback(), handover, paneLimited: async () => Boolean(state.limited), now: () => now });
  return { state, service, registry };
}

test("switches once only for a fresh exhausted account and a different healthy identity", async () => {
  const { service, state } = fixture();
  assert.equal(await service.tick(), 1);
  assert.deepEqual(state.calls, ["second"]);
  assert.equal(await service.tick(), 0);
});

test("never switches with drafts, other owners or no completed turn", async () => {
  for (const change of [
    (s) => { s.pending = true; }, (s) => { s.blocked = true; },
    (s) => { s.meta.profileId = "other"; },
    (s) => { s.meta.agentState = "working"; }, (s) => { delete s.meta.lastClaudeTurnCompletedAt; },
    (s) => { s.meta.autoClaudeSwitch = false; },
  ]) { const f = fixture(); change(f.state); assert.equal(await f.service.tick(), 0); assert.deepEqual(f.state.calls, []); }
});

test("a draft started during history preparation cancels the handover", async () => {
  const f = fixture();
  f.service.handover.switch = async (args) => { f.state.pending = true; const error = await args.extraBlocker(); if (error) throw new Error(error); f.state.calls.push(args.targetAccountId); };
  assert.equal(await f.service.tick(), 0);
  assert.deepEqual(f.state.calls, []);
});
