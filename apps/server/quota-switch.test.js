// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { AccountAutoSwitch, CodexAutoSwitch, EngineAutoSwitch, Subscriptions, pickAccount } from "./quota-switch.js";

const now = Date.parse("2026-11-27T12:00:00Z");
const quota = (percent, age = 0) => ({ updatedAt: new Date(now - age).toISOString(), windows: [{ remainingPercent: percent }, { remainingPercent: 80 }] });
const memoryStore = () => { const data = {}; return { get: (key) => data[key] || null, set: async (key, value) => { data[key] = value; }, data }; };

test("subscriptions: enabled by default, disabled per key, mode per profile", async () => {
  const subscriptions = new Subscriptions({ store: memoryStore() });
  assert.equal(subscriptions.enabled("codex"), true);
  await subscriptions.setEnabled("codex:primary", false);
  await subscriptions.setEnabled("claude:claude-abc", false);
  assert.equal(subscriptions.enabled("codex", null), false);
  assert.equal(subscriptions.enabled("claude", "claude-abc"), false);
  assert.deepEqual(subscriptions.disabledKeys().sort(), ["claude:claude-abc", "codex:primary"]);
  await subscriptions.setEnabled("codex:primary", true);
  assert.equal(subscriptions.enabled("codex"), true);
  await assert.rejects(subscriptions.setEnabled("../etc", false));
  // Engines signed in on the machine itself keep a hand-picked plan under <engine>:primary.
  await subscriptions.setManualPlan("gemini:primary", "google_ai_pro");
  assert.equal(subscriptions.manualPlan("gemini:primary"), "google_ai_pro");
  await assert.rejects(subscriptions.setManualPlan("gemini:other", "google_ai_pro"));
  assert.equal(subscriptions.mode("p1"), "account");
  await subscriptions.setMode("p1", "engine");
  assert.equal(subscriptions.mode("p1"), "engine");
  assert.equal(subscriptions.mode("p2"), "account");
  await assert.rejects(subscriptions.setMode("p1", "always"));
});

test("pickAccount: only enabled, connected accounts with fresh positive quota, never the current one", () => {
  const accounts = [
    { id: "a", connected: true, quota: quota(20) },
    { id: "b", connected: true, quota: quota(60) },
    { id: "c", connected: true, enabled: false, quota: quota(90) },
    { id: "d", connected: false, quota: quota(95) },
    { id: "e", connected: true, quota: quota(99, 16 * 60_000) },
    { id: "f", connected: true, quota: null },
    { id: "g", connected: true, quota: quota(0) },
  ];
  assert.equal(pickAccount(accounts, { currentId: "x", now }).id, "b");
  assert.equal(pickAccount(accounts, { currentId: "b", now }).id, "a");
  assert.equal(pickAccount([{ id: "primary", connected: true, quota: quota(50) }], { currentId: null, now }), null);
  assert.equal(pickAccount(accounts.slice(2), { now }), null);
});

function harness(Kind, overrides = {}) {
  const calls = [];
  const sessions = overrides.sessions || [{ id: "s1", managed: true, assistant: "codex" }];
  const metadata = overrides.metadata || { s1: { profileId: "main", codexAccountId: null } };
  const watcher = new Kind({
    listSessions: async () => sessions, metadata: (id) => metadata[id], primaryProfileId: "main", now: () => overrides.clock?.() ?? now, log: { warn: () => {} },
    mode: () => overrides.mode || "engine", paneLimited: async (id) => (overrides.limited || ["s1"]).includes(id),
    accounts: async () => overrides.accounts || [{ id: "codex-b", connected: true, quota: quota(40) }],
    switchAccount: async (args) => { calls.push(["account", args.id, args.target.id]); },
    sameEngineReady: async () => overrides.sameEngineReady || false,
    target: async () => (overrides.target === undefined ? { target: "claude", claudeAccountId: "claude-1" } : overrides.target),
    migrate: async (args) => { calls.push(["engine", args.session.id, args.target, args.claudeAccountId]); },
    ...overrides.options,
  });
  return { watcher, calls };
}

test("Codex: switches a limited agent to the other account, once per 15 min", async () => {
  const { watcher, calls } = harness(CodexAutoSwitch);
  assert.equal(await watcher.tick(), 1);
  assert.equal(await watcher.tick(), 0);
  assert.deepEqual(calls, [["account", "s1", "codex-b"]]);
});

test("Codex: a member's agent switches too, among the accounts they may use", async () => {
  const { watcher, calls } = harness(CodexAutoSwitch, { metadata: { s1: { profileId: "other" } } });
  assert.equal(await watcher.tick(), 1);
  assert.deepEqual(calls, [["account", "s1", "codex-b"]]);
});

test("Codex: nothing without limit, when off, for an opted-out agent, or without confirmed quota", async () => {
  for (const overrides of [{ limited: [] }, { mode: "off" }, { metadata: { s1: { profileId: "main", autoClaudeSwitch: false } } }, { accounts: [{ id: "codex-b", connected: true, quota: quota(40, 20 * 60_000) }] }, { accounts: [{ id: "codex-b", connected: true, enabled: false, quota: quota(40) }] }]) {
    const { watcher, calls } = harness(CodexAutoSwitch, overrides);
    assert.equal(await watcher.tick(), 0);
    assert.deepEqual(calls, []);
  }
});

test("Other engines: each profile switches its own agent to one of its accounts, never without confirmed quota", async () => {
  const sessions = [{ id: "s1", managed: true, assistant: "antigravity" }];
  const options = { engines: ["antigravity", "gemini"] };
  let seen = null;
  const accounts = async (metadata) => { seen = metadata.profileId; return [{ id: "antigravity-b", connected: true, quota: quota(40) }]; };
  const member = harness(AccountAutoSwitch, { sessions, metadata: { s1: { profileId: "member", engineAccountId: null } }, options: { ...options, accounts } });
  assert.equal(await member.watcher.tick(), 1);
  assert.equal(seen, "member");
  assert.deepEqual(member.calls, [["account", "s1", "antigravity-b"]]);
  for (const overrides of [{ mode: "off" }, { accounts: [{ id: "antigravity-b", connected: true, quota: null }] }, { metadata: { s1: { profileId: "main", engineAccountId: "antigravity-b" } }, accounts: [{ id: "antigravity-b", connected: true, quota: quota(40) }] }]) {
    const { watcher, calls } = harness(AccountAutoSwitch, { sessions, metadata: { s1: { profileId: "main", engineAccountId: null } }, ...overrides, options });
    assert.equal(await watcher.tick(), 0);
    assert.deepEqual(calls, []);
  }
});

test("subscriptions: a plan picked by hand is kept per key and can be cleared", async () => {
  const subscriptions = new Subscriptions({ store: memoryStore() });
  assert.equal(subscriptions.manualPlan("antigravity"), null);
  await subscriptions.setManualPlan("antigravity", "google_ai_pro");
  assert.equal(subscriptions.manualPlan("antigravity"), "google_ai_pro");
  await subscriptions.setManualPlan("antigravity", null);
  assert.equal(subscriptions.manualPlan("antigravity"), null);
  await assert.rejects(subscriptions.setManualPlan("../etc", "pro"));
});

test("Engine: waits for the grace period, then migrates only in engine mode", async () => {
  let clock = now;
  const { watcher, calls } = harness(EngineAutoSwitch, { clock: () => clock });
  assert.equal(await watcher.tick(), 0);
  clock += 3 * 60_000;
  assert.equal(await watcher.tick(), 1);
  assert.deepEqual(calls, [["engine", "s1", "claude", "claude-1"]]);
  for (const overrides of [{ mode: "account" }, { sameEngineReady: true }, { target: null }, { options: { hasPending: () => true } }, { options: { busy: () => true } }]) {
    const { watcher: other, calls: none } = harness(EngineAutoSwitch, { ...overrides, options: { graceMs: 0, ...overrides.options } });
    assert.equal(await other.tick(), 0);
    assert.deepEqual(none, []);
  }
});

test("Engine: a limit that clears resets the grace period", async () => {
  let clock = now; let limited = ["s1"];
  const { watcher, calls } = harness(EngineAutoSwitch, { clock: () => clock, options: { paneLimited: async (id) => limited.includes(id) } });
  await watcher.tick();
  clock += 2 * 60_000; limited = []; await watcher.tick();
  clock += 2 * 60_000; limited = ["s1"]; await watcher.tick();
  assert.deepEqual(calls, []);
});

test("saved priority: stored per profile, reset with null, ranks the next account", async () => {
  const subscriptions = new Subscriptions({ store: memoryStore() });
  assert.equal(subscriptions.priority("p1"), null);
  await subscriptions.setPriority("p1", ["codex:codex-b", "claude:claude-a", "codex:codex-b"]);
  assert.deepEqual(subscriptions.priority("p1"), ["codex:codex-b", "claude:claude-a"]);
  assert.equal(subscriptions.priority("p2"), null);
  await assert.rejects(subscriptions.setPriority("p1", ["../etc"]));
  await assert.rejects(subscriptions.setPriority("p1", "codex:primary"));
  await subscriptions.setPriority("p1", null);
  assert.equal(subscriptions.priority("p1"), null);
  const accounts = [{ id: "low", connected: true, quota: quota(20) }, { id: "high", connected: true, quota: quota(90) }];
  assert.equal(pickAccount(accounts, { now }).id, "high");
  assert.equal(pickAccount(accounts, { now, rank: (account) => account.id === "low" ? 0 : 1 }).id, "low");
});

test("Codex: the switch follows the profile's saved priority", async () => {
  const { watcher, calls } = harness(CodexAutoSwitch, {
    accounts: [{ id: "codex-b", connected: true, quota: quota(90) }, { id: "codex-c", connected: true, quota: quota(30) }],
    options: { rank: () => (account) => account.id === "codex-c" ? 0 : 1 },
  });
  await watcher.tick();
  assert.deepEqual(calls, [["account", "s1", "codex-c"]]);
});
