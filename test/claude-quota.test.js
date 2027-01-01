// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ClaudeAccountQuotas } from "../apps/server/claude-account-quotas.js";
import { selectClaudeAccount } from "../apps/server/claude-account-selection.js";
import { ClaudeAccounts } from "../apps/server/claude-accounts.js";
import { ClaudeQuotaService } from "../apps/server/claude-quota.js";
import { readClaudeQuota } from "../apps/server/claude-quota-cli.js";

test("Claude 429 does not fabricate an exhausted quota", async () => {
  let saved = null;
  const service = new ClaudeQuotaService({
    store: { get: () => ({}), set: async (_key, value) => { saved = value; } },
    credentialsFile: new URL("fixtures/claude-credentials.json", import.meta.url),
    fetchImpl: async () => ({ ok: false, status: 429, headers: new Headers({ "retry-after": "60" }) }),
  });
  await service.refresh();
  assert.equal(saved, null);
});

test("Claude 401 preserves previous quota if available", async () => {
  let saved = null;
  const previousQuota = { fiveHour: { remainingPercent: 50, resetsAt: "2026-09-06T22:00:00.000Z" } };
  const service = new ClaudeQuotaService({
    store: { get: () => previousQuota, set: async (_key, value) => { saved = value; } },
    credentialsFile: new URL("fixtures/claude-credentials.json", import.meta.url),
    fetchImpl: async () => ({ ok: false, status: 401, headers: new Headers() }),
  });
  const res = await service.refresh();
  assert.deepEqual(res, previousQuota);
  assert.equal(saved, null);
});

test("a secondary Claude account only writes its own quota key", async () => {
  const writes = [];
  const service = new ClaudeQuotaService({
    store: { get: () => null, set: async (key, value) => writes.push({ key, value }) },
    storeKey: "claude-account:test",
    credentialsFile: new URL("fixtures/claude-credentials.json", import.meta.url),
    fetchImpl: async () => ({ ok: false, status: 401, headers: new Headers({ "retry-after": "60" }) }),
  });
  await service.refresh();
  assert.deepEqual(writes.map((entry) => entry.key), ["claude-account:test"]);
  assert.equal(writes[0].value.status, "loggedOut");
});

// On a Mac, Claude Code may keep a sign-in in the Keychain: the account folder then holds no credentials file.
const NOW = Date.parse("2027-01-01T19:22:00.000Z");
const figures = (left) => ({ fiveHour: { remainingPercent: left, resetsAt: "2027-01-01T23:00:00.000Z" }, sevenDay: { remainingPercent: 80, resetsAt: "2027-01-05T23:00:00.000Z" } });

function keychainAccount({ status = { connected: true, identity: "a" }, stored = null, running = false } = {}) {
  const values = new Map([["claude-account:mac", stored]]);
  const writes = [];
  const runs = [];
  const store = { get: (key) => values.get(key), set: async (key, value) => { values.set(key, value); writes.push(value); } };
  const clock = { at: NOW };
  const registry = new ClaudeAccountQuotas({
    accounts: { list: () => [{ id: "mac", name: "Mac" }], configFor: () => "/nowhere/mac", inspect: async (id) => (id ? status : { connected: false, identity: null }) },
    store, primaryQuota: { refresh: async () => {} }, accountRunning: async () => running, now: () => clock.at,
    readQuota: async (_dir, token) => { runs.push(token); await new Promise((resolve) => setTimeout(resolve, 5)); return { status: "ok", quota: figures(67) }; },
  });
  return { registry, writes, runs, clock, reading: () => values.get("claude-account:mac") };
}
const live = { ...figures(67), source: "statusline-live", updatedAt: new Date(NOW - 60_000).toISOString() };

test("a sign-in without a file keeps the figures of its agents, however often a screen asks", async () => {
  const { registry, writes, runs, reading } = keychainAccount({ stored: live, running: true });
  for (let i = 0; i < 3; i += 1) await registry.look();
  await registry.refresh();
  await registry.refreshToChoose();
  assert.deepEqual([reading(), writes, runs], [live, [], []]);
  assert.equal(selectClaudeAccount(registry.snapshot(), { now: NOW })?.id, "mac");
});

test("a sign-in without a file and without agents is read by Claude Code, once for every caller and without a token", async () => {
  const { registry, runs, clock, reading } = keychainAccount();
  await Promise.all([registry.look(), registry.look(), registry.refresh({ looked: true })]);
  assert.deepEqual(runs, [null]);
  assert.equal(reading().source, "usage-live");
  assert.equal(reading().fiveHour.remainingPercent, 67);
  clock.at += 5_000;
  await registry.look();
  assert.equal(runs.length, 1);
});

test("only Claude Code says that an account is signed out; no answer changes nothing", async () => {
  const out = keychainAccount({ status: { connected: false, identity: null }, stored: live });
  await out.registry.refresh({ looked: true });
  await out.registry.look();
  assert.equal(out.reading().status, "loggedOut");
  assert.deepEqual([out.writes.length, out.runs], [1, []]);

  const silent = keychainAccount({ status: { connected: false, identity: null, unchecked: true }, stored: live });
  await silent.registry.refresh({ looked: true });
  assert.deepEqual([silent.reading(), silent.writes, silent.runs], [live, [], []]);
});

test("the sign-in check tells an account signed out from a check that failed", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-inspect-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = `claude-${"a".repeat(24)}`;
  const answering = (run) => new ClaudeAccounts({ root, run, store: { get: () => ({ name: "Mac" }), all: () => ({}) } }).inspect(id);
  const exit1 = Object.assign(new Error("exit 1"), { stdout: '{"loggedIn":false,"authMethod":"none"}' });
  const signedOut = await answering(async () => { throw exit1; });
  assert.deepEqual([signedOut.connected, signedOut.unchecked], [false, undefined]);
  const failed = await answering(async () => { throw Object.assign(new Error("timeout"), { stdout: "" }); });
  assert.deepEqual([failed.connected, failed.unchecked], [false, true]);
});

test("Claude Code reads the quota with its own sign-in: no token given, and the machine's profile keeps its default folder", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-read-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = path.join(dir, "fake.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(path.join(dir, "seen.json"))}, JSON.stringify({ token: "CLAUDE_CODE_OAUTH_TOKEN" in process.env, folder: process.env.CLAUDE_CONFIG_DIR || null }));
console.log(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.33, resetsAt: 1798844400 } } } }));`);
  const command = [process.execPath, fake];
  const seen = () => JSON.parse(fs.readFileSync(path.join(dir, "seen.json"), "utf8"));
  assert.equal((await readClaudeQuota(dir, null, { command })).quota.fiveHour.remainingPercent, 67);
  assert.deepEqual(seen(), { token: false, folder: dir });
  await readClaudeQuota(dir, null, { command, isDefaultFolder: true });
  assert.deepEqual(seen(), { token: false, folder: null });
});
