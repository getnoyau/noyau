// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { ClaudeAccountQuotas } from "./claude-account-quotas.js";

test("quotas are isolated and duplicate account identity is indicated without exposing it", async () => {
  const data = new Map([["claude", { sevenDay: { remainingPercent: 40 } }]]);
  const store = { get: (key) => data.get(key), set: async (key, value) => data.set(key, value) };
  const accounts = { list: () => [{ id: "one", name: "Premier" }, { id: "two", name: "Deuxième" }], inspect: async (id) => ({ connected: true, identity: id === "two" ? "private-other" : "private-same" }) };
  const quotaFactory = (id) => ({ refresh: async () => store.set(`claude-account:${id}`, { sevenDay: { remainingPercent: id === "one" ? 20 : 90 }, token: "fake-secret" }) });
  const service = new ClaudeAccountQuotas({ accounts, store, primaryQuota: { refresh: async () => {} }, quotaFactory, now: () => 1000 });
  await service.refresh();
  const view = service.view();
  // The hidden profile no longer appears: only the accounts from settings.
  assert.deepEqual(view.map((account) => account.id), ["one", "two"]);
  assert.equal(view[0].duplicateOf, null);
  assert.equal(view[1].duplicateOf, null);
  assert.equal(view[0].quota.sevenDay.remainingPercent, 20);
  assert.equal(view[1].quota.sevenDay.remainingPercent, 90);
  assert.doesNotMatch(JSON.stringify(view), /private-same|private-other|fake-secret/);
});

test("failed or unavailable account never borrows another account quota", async () => {
  const store = { get: (key) => key === "claude" ? { fiveHour: { remainingPercent: 100 } } : null };
  const accounts = { list: () => [{ id: "other", name: "Second" }], inspect: async (id) => id ? { connected: false, identity: null } : { connected: true, identity: "private" } };
  const service = new ClaudeAccountQuotas({ accounts, store, primaryQuota: { refresh: async () => {} }, quotaFactory: () => ({ refresh: async () => { throw new Error("redacted"); } }) });
  await service.refresh();
  assert.equal(service.view()[0].quota, null);
  assert.equal(service.view()[0].connected, false);
  assert.equal(service.view()[0].identityKnown, false);
});

test("newly added profiles remain unverified rather than being called disconnected", async () => {
  let entries = [];
  const accounts = { list: () => entries, inspect: async () => ({ connected: true, identity: "private" }) };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null }, primaryQuota: { refresh: async () => {} }, quotaFactory: () => ({ refresh: async () => {} }) });
  await service.refresh();
  entries = [{ id: "new", name: "Nouveau" }];
  assert.equal(service.view()[0].checkedAt, null);
});

test("statusline quota cannot cross from a primary account to a stale secondary binding", async () => {
  const { claudeStatusQuotaKey } = await import("./claude-account-quotas.js");
  const other = "claude-0123456789abcdef01234567";
  assert.equal(claudeStatusQuotaKey({ claudeAccountId: null }, { claudeAccountId: other }), "claude");
  assert.equal(claudeStatusQuotaKey({ claudeAccountId: other }, { claudeAccountId: null }), `claude-account:${other}`);
  assert.equal(claudeStatusQuotaKey(null, null), null);
  assert.equal(claudeStatusQuotaKey({ claudeAccountId: "invalid" }, null), null);
});

test("reconnection updates duplicate identity and clears the old account's quota", async () => {
  let identity = "same";
  const data = new Map([["claude-account:two", { sevenDay: { remainingPercent: 42 } }]]);
  const store = { get: (key) => data.get(key), set: async (key, value) => data.set(key, value) };
  const accounts = { list: () => [{ id: "one", name: "One" }, { id: "two", name: "Two" }], inspect: async (id) => ({ connected: true, identity: id === "two" ? identity : "same" }) };
  const service = new ClaudeAccountQuotas({ accounts, store, primaryQuota: { refresh: async () => {} } });
  await service.refreshIdentities();
  assert.equal(service.view()[1].duplicateOf, "one");
  identity = "other";
  await service.refreshIdentities();
  assert.equal(service.view()[1].duplicateOf, null);
  assert.equal(service.view()[1].quota, null);
});

test("an account window whose reset has passed shows as renewed", async () => {
  const now = Date.parse("2026-11-29T21:00:00Z");
  const data = new Map([["claude-account:one", { sevenDay: { remainingPercent: 0, resetsAt: "2026-11-29T20:00:00Z" }, fiveHour: { remainingPercent: 50, resetsAt: "2026-11-29T23:00:00Z" } }]]);
  const store = { get: (key) => data.get(key), set: async (key, value) => data.set(key, value) };
  const accounts = { list: () => [{ id: "one", name: "Premier" }], inspect: async () => ({ connected: true, identity: "x" }) };
  const service = new ClaudeAccountQuotas({ accounts, store, primaryQuota: { refresh: async () => {} }, quotaFactory: () => ({ refresh: async () => {} }), now: () => now });
  await service.refreshIdentities();
  const one = service.view().find((account) => account.id === "one");
  assert.equal(one.quota.sevenDay.remainingPercent, 100);
  assert.equal(one.quota.fiveHour.remainingPercent, 50);
});

test("an account whose token could not be renewed is flagged, and only an idle one may be renewed", async () => {
  const services = new Map();
  const accounts = { list: () => [{ id: "one", name: "Premier" }, { id: "two", name: "Second" }], inspect: async () => ({ connected: true, identity: null }) };
  const quotaFactory = (id) => { const service = { refresh: async () => {}, tokenExpired: id === "two" }; services.set(id, service); return service; };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null }, primaryQuota: { refresh: async () => {} }, quotaFactory });
  await service.refresh();
  assert.deepEqual(service.view().map((account) => account.tokenExpired), [undefined, true]);
});

test("identities are re-inspected only when credentials change or after five minutes", async () => {
  let stamp = "a", inspections = 0, clock = 0;
  const accounts = { list: () => [{ id: "one", name: "One" }], credentialStamp: async () => stamp, inspect: async () => { inspections += 1; return { connected: true, identity: "x" }; } };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null, set: async () => {} }, primaryQuota: { refresh: async () => {} }, now: () => clock });
  await service.refreshIdentities();
  assert.equal(inspections, 2);
  clock += 15_000; await service.refreshIdentities();
  assert.equal(inspections, 2);
  stamp = "b"; await service.refreshIdentities();
  assert.equal(inspections, 4);
  clock += 5 * 60_000; await service.refreshIdentities();
  assert.equal(inspections, 6);
});

test("reading: the account's own quota, or the freshest one of the same Claude login", async () => {
  const quotas = {
    claude: { sevenDay: { remainingPercent: 94 }, updatedAt: "2026-12-07T00:00:00Z" },
    "claude-account:one": { sevenDay: { remainingPercent: 62 }, updatedAt: "2026-12-17T19:00:00Z" },
  };
  const identities = { one: "alice", two: "bob" };
  const accounts = { list: () => [{ id: "one", name: "One" }, { id: "two", name: "Two" }], inspect: async (id) => ({ connected: true, identity: identities[id] || "alice" }) };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: (key) => quotas[key] || null, set: async () => {} }, primaryQuota: { refresh: async () => {} } });
  assert.equal(service.reading(null).sevenDay.remainingPercent, 94);
  await service.refreshIdentities();
  assert.equal(service.reading("one").sevenDay.remainingPercent, 62);
  assert.equal(service.reading(null).sevenDay.remainingPercent, 62, "the hidden profile shares the named account's login");
  assert.equal(service.reading("two"), null);
  assert.equal(service.reading("gone"), null);
});

test("duplicate identity flags the account whose name does not match the signed-in email", async () => {
  const accounts = {
    list: () => [{ id: "one", name: "alice@example.com" }, { id: "two", name: "bob@example.com" }],
    inspect: async (id) => ({ connected: true, identity: "bob-id", nameMatchesEmail: id === "two" }),
  };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null, set: async () => {} }, primaryQuota: { refresh: async () => {} } });
  await service.refreshIdentities();
  const [one, two] = service.view();
  assert.equal(one.duplicateOf, "two");
  assert.equal(two.duplicateOf, null);
});

test("choosing an account also measures idle ones, once for callers arriving together, never a disabled one", async () => {
  let now = 1_000_000;
  const asked = [];
  const accounts = { list: () => [{ id: "claude-a" }, { id: "claude-off", enabled: false }], inspect: async () => ({ connected: true, identity: null }) };
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null, set: async () => {} }, primaryQuota: { refresh: async () => {} }, quotaFactory: (id) => ({ refresh: async ({ choosing }) => { asked.push([id, choosing]); } }), now: () => now });
  const background = service.refresh();
  await Promise.all([background, service.refreshToChoose(), service.refreshToChoose()]);
  assert.deepEqual(asked, [["claude-a", false], ["claude-off", false], ["claude-a", true], ["claude-off", false]]);
  await service.refreshToChoose();
  assert.equal(asked.length, 4, "just measured");
  now += 2 * 60_000;
  await service.refreshToChoose();
  assert.equal(asked.length, 6);
});

test("looking at the quotas reads the accounts the person can use, and the card says a read under way or failed", async () => {
  const asked = [];
  const accounts = { list: () => [{ id: "one", name: "Premier" }, { id: "two", name: "Second" }], inspect: async () => ({ connected: true, identity: null }) };
  const quotaFactory = (id) => ({ isReading: id === "one", readFailed: id === "two", refresh: async ({ looked }) => { asked.push([id, looked]); } });
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null }, primaryQuota: { refresh: async () => {} }, quotaFactory });
  await service.look((id) => id !== "two");
  assert.deepEqual(asked, [["one", true]]);
  await service.look();
  await service.refreshIdentities();
  assert.deepEqual(service.view().map((account) => [account.reading, account.readFailed]), [[true, undefined], [undefined, true]]);
});

test("the refresh button does not settle for a reading already under way", async () => {
  const asked = [];
  let release;
  const accounts = { list: () => [{ id: "one" }], inspect: async () => ({ connected: true, identity: null }) };
  const quotaFactory = () => ({ refresh: async ({ forced }) => { asked.push(forced); if (!forced) await new Promise((resolve) => { release = resolve; }); } });
  const service = new ClaudeAccountQuotas({ accounts, store: { get: () => null }, primaryQuota: { refresh: async () => {} }, quotaFactory });
  const background = service.refresh();
  const button = service.refresh({ forced: true });
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  release();
  await Promise.all([background, button]);
  assert.deepEqual(asked, [false, true]);
});
