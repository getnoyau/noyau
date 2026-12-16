// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeAutoSwitch, claudeQuotaExhausted } from "./claude-auto-switch.js";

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

test("fails closed for duplicates, missing identity, stale quota and past reset", async () => {
  for (const change of [
    (f) => { f.state.accounts[1].identity = "identity-a"; },
    (f) => { f.state.accounts[1].identity = null; },
    (f) => { f.state.accounts[1].quota.updatedAt = new Date(now - 900001).toISOString(); },
    (f) => { f.state.accounts[0].quota.fiveHour.resetsAt = new Date(now - 1).toISOString(); },
    (f) => { f.registry.checkedAt = new Date(now - 900001).toISOString(); },
    (f) => { f.state.accounts[0].quota.source = "usage-poll-throttled"; },
    (f) => { f.state.accounts[1].quota.source = "usage-poll-throttled"; },
    (f) => { delete f.state.accounts[0].quota.source; },
    (f) => { f.state.accounts[1].enabled = false; },
    (f) => { f.service.enabled = () => false; },
  ]) { const f = fixture(); change(f); assert.equal(await f.service.tick(), 0); assert.deepEqual(f.state.calls, []); }
  assert.equal(claudeQuotaExhausted({ ...quota(0, 20), updatedAt: new Date(now + 1).toISOString() }, now), false);
});

test("never switches with drafts, other owners or no completed turn", async () => {
  for (const change of [
    (s) => { s.pending = true; }, (s) => { s.blocked = true; },
    (s) => { s.meta.profileId = "other"; },
    (s) => { s.meta.agentState = "working"; }, (s) => { delete s.meta.lastClaudeTurnCompletedAt; },
    (s) => { s.meta.autoClaudeSwitch = false; },
  ]) { const f = fixture(); change(f.state); assert.equal(await f.service.tick(), 0); assert.deepEqual(f.state.calls, []); }
});

test("identity is rechecked immediately before switch", async () => {
  const f = fixture();
  f.registry.accounts.inspect = async () => ({ connected: true, identity: "identity-a" });
  assert.equal(await f.service.tick(), 0);
  assert.deepEqual(f.state.calls, []);
});

test("a newly queued message prevents automatic handover", async () => {
  const f = fixture(); let behind = false;
  f.service.withLock = async (_id, callback) => callback(() => behind);
  f.service.handover.switch = async (args) => { behind = true; const error = await args.extraBlocker(); if (error) throw new Error(error); f.state.calls.push(args.targetAccountId); };
  assert.equal(await f.service.tick(), 0);
  assert.deepEqual(f.state.calls, []);
});

test("a draft started during history preparation cancels the handover", async () => {
  const f = fixture();
  f.service.handover.switch = async (args) => { f.state.pending = true; const error = await args.extraBlocker(); if (error) throw new Error(error); f.state.calls.push(args.targetAccountId); };
  assert.equal(await f.service.tick(), 0);
  assert.deepEqual(f.state.calls, []);
});

test("automatic controller and real handover coordinate a synthetic isolated account change", async () => {
  const { ClaudeAccountHandover } = await import("./claude-account-handover.js");
  const f = fixture();
  let prepared = false;
  f.service.handover = new ClaudeAccountHandover({
    connected: async () => true,
    blocker: async () => null,
    prepare: async () => { prepared = true; return { history: [{ text: "synthetic" }], prompt: "synthetic handover" }; },
    spawn: async ({ targetAccountId, extraBlocker }) => { const blocked = await extraBlocker(); if (blocked) throw new Error(blocked); f.state.meta = { ...f.state.meta, claudeAccountId: targetAccountId }; return { id: "agent" }; },
  });
  assert.equal(await f.service.tick(), 1);
  assert.equal(prepared, true);
  assert.equal(f.state.meta.claudeAccountId, "second");
  assert.equal(await f.service.tick(), 0);
});

test("identity is revalidated after preparing the handover", async () => {
  const f = fixture(); let changed = false;
  const original = f.registry.accounts.inspect;
  f.registry.accounts.inspect = async (id) => changed ? { connected: true, identity: "identity-a" } : original(id);
  f.service.handover.switch = async (args) => { changed = true; const error = await args.extraBlocker(); if (error) throw new Error(error); f.state.calls.push(args.targetAccountId); };
  assert.equal(await f.service.tick(), 0);
  assert.deepEqual(f.state.calls, []);
});

test("limit screen switches even while viewed, mid-turn or with stale quota reading", async () => {
  const f = fixture();
  Object.assign(f.state, { limited: true, clients: true });
  f.state.meta.agentState = "working"; delete f.state.meta.lastClaudeTurnCompletedAt;
  f.state.accounts[0].quota = { source: "usage-poll-throttled" };
  assert.equal(await f.service.tick(), 1);
  assert.deepEqual(f.state.calls, ["second"]);
  for (const change of [(s) => { s.pending = true; }, (s) => { s.accounts[1].identity = "identity-a"; }, (s) => { s.accounts[1].quota = quota(0, 0); }, (s) => { s.meta.autoClaudeSwitch = false; }]) {
    const g = fixture(); g.state.limited = true; change(g.state); assert.equal(await g.service.tick(), 0); assert.deepEqual(g.state.calls, []);
  }
});

test("viewers and autonomy no longer prevent switching an exhausted account", async () => {
  for (const change of [(s) => { s.clients = true; }, (s) => { s.meta.autonomy = { enabled: true }; }]) {
    const f = fixture(); change(f.state); assert.equal(await f.service.tick(), 1); assert.deepEqual(f.state.calls, ["second"]);
  }
});

test("finished agent on an exhausted account: idle accounts are measured to find the next one", async () => {
  const f = fixture();
  f.state.accounts[1].quota.updatedAt = new Date(now - 3 * 3600_000).toISOString();
  f.registry.refresh = async () => {};
  f.registry.refreshToChoose = async () => { f.state.accounts[1].quota = quota(70, 80); };
  assert.equal(await f.service.tick(), 1);
  assert.deepEqual(f.state.calls, ["second"]);
});

test("agent stopped by the limit: target account reading refreshed before giving up", async () => {
  const f = fixture();
  f.state.limited = true;
  f.state.accounts[1].quota.updatedAt = new Date(now - 3 * 3600_000).toISOString();
  let refreshed = 0;
  f.registry.refresh = async () => {};
  f.registry.refreshToChoose = async () => { refreshed += 1; f.state.accounts[1].quota = quota(70, 80); };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await f.service.tick(), 1); } finally { console.warn = warn; }
  assert.equal(refreshed, 1);
  assert.deepEqual(f.state.calls, ["second"]);
});

test("refused switch on limit: reason kept for diagnosis", async () => {
  const f = fixture();
  f.state.limited = true; f.state.blocked = true;
  const warn = console.warn; const logs = []; console.warn = (line) => logs.push(line);
  try { assert.equal(await f.service.tick(), 0); } finally { console.warn = warn; }
  assert.equal(f.service.skipped.get("agent").reason, "blocked");
  assert.equal(logs.length, 1);
});

test("the Claude switch follows the profile's saved priority", async () => {
  const { service, state } = fixture();
  state.accounts.push({ id: "third", connected: true, identity: "identity-c", quota: quota(40, 30) });
  service.rank = (profileId) => profileId === "owner" ? (account) => account.id === "third" ? 0 : 1 : null;
  assert.equal(await service.tick(), 1);
  assert.deepEqual(state.calls, ["third"]);
});
