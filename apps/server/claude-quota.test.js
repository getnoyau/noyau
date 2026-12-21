// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeQuotaService, probeClaudeToken, retryAfterMs } from "./claude-quota.js";

test("a throttled usage request preserves the last real quota and timestamp", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "claude-quota-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "credentials.json");
  await fs.writeFile(file, JSON.stringify({ claudeAiOauth: { accessToken: "fake" } }));
  const previous = { source: "usage-live", updatedAt: "2026-01-01T00:00:00Z", fiveHour: { remainingPercent: 65 } };
  let stored = previous;
  const service = new ClaudeQuotaService({ credentialsFile: file, store: { get: () => stored, set: async (_key, value) => { stored = value; } }, fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.deepEqual(await service.refresh(), previous);
  assert.deepEqual(stored, previous);
  stored = null;
  assert.equal(await service.refresh(), null);
});

async function idleAccount(t, oauth, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "claude-quota-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, ".credentials.json");
  const write = (value) => fs.writeFile(file, JSON.stringify({ claudeAiOauth: value }));
  await write(oauth);
  let stored = { source: "usage-live", updatedAt: "2026-01-01T00:00:00Z", fiveHour: { remainingPercent: 65 } };
  const clock = { now: Date.parse("2026-01-01T12:00:00Z") };
  const calls = { renew: 0, fetch: 0 };
  const service = new ClaudeQuotaService({
    credentialsFile: file,
    store: { get: () => stored, set: async (_key, value) => { stored = value; } },
    fetchImpl: options.fetchImpl || (async () => { calls.fetch += 1; return { ok: true, json: async () => ({ five_hour: { utilization: 20, resets_at: "2026-01-01T15:00:00Z" } }) }; }),
    renew: options.renew === null ? null : async () => { calls.renew += 1; await options.renew?.(write, clock); },
    canRenew: options.canRenew || (async () => true),
    now: () => clock.now,
    log: { warn() {} },
  });
  return { service, clock, calls, write };
}

const HOUR = 60 * 60_000;

test("retryAfterMs reads seconds and HTTP dates, and ignores anything else", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  assert.equal(retryAfterMs("120", now), 120_000);
  assert.equal(retryAfterMs(new Date(now + 30_000).toUTCString(), now), 30_000);
  assert.equal(retryAfterMs(new Date(now - 30_000).toUTCString(), now), 0);
  assert.equal(retryAfterMs(null, now), null);
  assert.equal(retryAfterMs("soon", now), null);
});

test("an idle account's expired token is renewed through Claude Code, then read", async (t) => {
  const { service, clock, calls } = await idleAccount(t, { accessToken: "old", refreshToken: "r", expiresAt: Date.parse("2026-01-01T11:00:00Z") }, {
    renew: (write, clock) => write({ accessToken: "new", refreshToken: "r", expiresAt: clock.now + 8 * HOUR }),
  });
  const quota = await service.refresh();
  assert.equal(calls.renew, 1);
  assert.equal(calls.fetch, 1);
  assert.equal(quota.fiveHour.remainingPercent, 80);
  assert.equal(service.tokenExpired, false);
  clock.now += 5 * 60_000;
  await service.refresh();
  assert.equal(calls.renew, 1);
});

test("a token close to expiry is renewed ahead, a fresh one is left alone", async (t) => {
  const soon = await idleAccount(t, { accessToken: "a", refreshToken: "r", expiresAt: Date.parse("2026-01-01T12:05:00Z") }, {
    renew: (write, clock) => write({ accessToken: "b", refreshToken: "r", expiresAt: clock.now + 8 * HOUR }),
  });
  await soon.service.refresh();
  assert.equal(soon.calls.renew, 1);
  const fresh = await idleAccount(t, { accessToken: "a", refreshToken: "r", expiresAt: Date.parse("2026-01-01T14:00:00Z") });
  await fresh.service.refresh();
  assert.equal(fresh.calls.renew, 0);
  assert.equal(fresh.calls.fetch, 1);
});

test("an account in use is never renewed and its expired token is not reported as final", async (t) => {
  const { service, calls } = await idleAccount(t, { accessToken: "old", refreshToken: "r", expiresAt: Date.parse("2026-01-01T11:00:00Z") }, { canRenew: async () => false });
  await service.refresh();
  assert.equal(calls.renew, 0);
  assert.equal(service.tokenExpired, false);
});

test("a failed renewal shows « Jeton expiré », retried at most once an hour", async (t) => {
  const { service, clock, calls } = await idleAccount(t, { accessToken: "old", refreshToken: "r", expiresAt: Date.parse("2026-01-01T11:00:00Z") }, {
    renew: async () => { throw new Error("network down\nstack"); },
  });
  const previous = await service.refresh();
  assert.equal(calls.renew, 1);
  assert.equal(calls.fetch, 0);
  assert.equal(service.tokenExpired, true);
  assert.equal(previous.fiveHour.remainingPercent, 65);
  clock.now += 30 * 60_000;
  await service.refresh();
  assert.equal(calls.renew, 1);
  assert.equal(service.tokenExpired, true);
  clock.now += 31 * 60_000;
  await service.refresh();
  assert.equal(calls.renew, 2);
});

test("a lapsed refresh token or none at all needs a reconnection, with no renewal attempt", async (t) => {
  const lapsed = await idleAccount(t, { accessToken: "old", refreshToken: "r", refreshTokenExpiresAt: Date.parse("2026-01-01T10:00:00Z"), expiresAt: Date.parse("2026-01-01T11:00:00Z") });
  await lapsed.service.refresh();
  assert.equal(lapsed.calls.renew, 0);
  assert.equal(lapsed.service.tokenExpired, true);
  const none = await idleAccount(t, { accessToken: "old", expiresAt: Date.parse("2026-01-01T11:00:00Z") });
  await none.service.refresh();
  assert.equal(none.service.tokenExpired, true);
});

test("a 429 spaces the next readings by Retry-After, or backs off without it", async (t) => {
  let headers = { get: (name) => (name === "retry-after" ? "600" : null) };
  let fetches = 0;
  const { service, clock } = await idleAccount(t, { accessToken: "a", refreshToken: "r", expiresAt: Date.parse("2026-01-02T00:00:00Z") }, {
    fetchImpl: async () => { fetches += 1; return { ok: false, status: 429, headers }; },
  });
  await service.refresh();
  assert.equal(fetches, 1);
  clock.now += 9 * 60_000;
  await service.refresh();
  assert.equal(fetches, 1);
  clock.now += 2 * 60_000;
  headers = { get: () => null };
  await service.refresh();
  assert.equal(fetches, 2);
  // Second throttle in a row without Retry-After: twice the 5 min interval.
  clock.now += 9 * 60_000;
  await service.refresh();
  assert.equal(fetches, 2);
  clock.now += 2 * 60_000;
  await service.refresh();
  assert.equal(fetches, 3);
});

test("a renewed token lifts a throttle left by the expired one", async (t) => {
  let status = 429;
  const { service, clock, write } = await idleAccount(t, { accessToken: "a", refreshToken: "r", expiresAt: Date.parse("2026-01-01T12:30:00Z") }, {
    fetchImpl: async () => (status === 429 ? { ok: false, status, headers: { get: () => "3600" } } : { ok: true, json: async () => ({ five_hour: { utilization: 10 } }) }),
    renew: (write, clock) => write({ accessToken: "b", refreshToken: "r", expiresAt: clock.now + 8 * HOUR }),
  });
  await service.refresh();
  assert.ok(service.throttledUntil > clock.now);
  await write({ accessToken: "a", refreshToken: "r", expiresAt: clock.now + 60_000 });
  status = 200;
  const quota = await service.refresh();
  assert.equal(service.throttledUntil, 0);
  assert.equal(quota.fiveHour.remainingPercent, 90);
});

test("the usage poll stores account grants and only announces a gain after a baseline", async (t) => {
  const notices = [];
  let left = 2;
  const { service } = await idleAccount(t, { accessToken: "fake" }, {
    fetchImpl: async (url, { headers }) => {
      assert.equal(url, "https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1");
      assert.equal(headers.authorization, "Bearer fake");
      assert.equal(headers["anthropic-beta"], "oauth-2025-04-20");
      assert.equal(headers["user-agent"], "claude-cli/2.5.0 (external, cli)");
      return { ok: true, json: async () => ({ five_hour: { utilization: 20 }, cedar_ember: { grants: [{ id: "launch", resets_left: left }] } }) };
    },
  });
  service.cliVersion = () => "2.5.0";
  service.onLimitResetsGained = (count) => notices.push(count);
  for (const count of [2, 2, 0, 1, 1]) {
    left = count;
    assert.equal((await service.refresh()).limitResets.left, count);
  }
  assert.deepEqual(notices, [1]);
});

test("the smallest quota request uses the current Haiku and no setting it rejects", async () => {
  let body;
  await probeClaudeToken("fake", { fetchImpl: async (_url, options) => { body = JSON.parse(options.body); return { status: 200, headers: new Headers(), body: null }; } });
  assert.equal(body.model, "claude-haiku-5-5");
  assert.deepEqual(Object.keys(body).sort(), ["max_tokens", "messages", "model"]);
});
