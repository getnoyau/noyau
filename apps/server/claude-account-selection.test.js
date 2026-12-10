// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectClaudeAccount, selectClaudeFallback } from "./claude-account-selection.js";

const now = Date.parse("2026-01-01T12:00:00Z");
const account = (id, weekly = 50, hourly = 50) => ({ id, connected: true, quota: { updatedAt: new Date(now).toISOString(), sevenDay: { remainingPercent: weekly }, fiveHour: { remainingPercent: hourly } } });

test("selects the connected alternative with the most weekly quota", () => {
  assert.equal(selectClaudeAccount([account("current", 99), account("other", 30), account("best", 80)], { currentId: "current", now }).id, "best");
});

test("never selects exhausted, missing, stale, future or disconnected quota", () => {
  const stale = account("stale"); stale.quota.updatedAt = new Date(now - 900_001).toISOString();
  const future = account("future"); future.quota.updatedAt = new Date(now + 1).toISOString();
  const disconnected = account("disconnected"); disconnected.connected = false;
  const missing = account("missing"); delete missing.quota.fiveHour;
  assert.equal(selectClaudeAccount([account("weekly", 0), account("hourly", 40, 0), stale, future, disconnected, missing], { now }), null);
});

test("fallback requires a distinct identity, live quota and an enabled account", () => {
  const live = (id, identity, n = 50) => ({ ...account(id, n), identity, quota: { ...account(id, n).quota, source: "usage-live" } });
  const current = live("current", "same");
  const duplicate = live("duplicate", "same");
  const zero = live("zero", "zero", 0);
  const disabled = { ...live("disabled", "disabled"), enabled: false };
  const healthy = live("healthy", "healthy");
  assert.equal(selectClaudeFallback([current, duplicate, zero, disabled], { currentId: "current", now }), null);
  assert.equal(selectClaudeFallback([current, duplicate, zero, disabled, healthy], { currentId: "current", now })?.id, "healthy");
});

test("a saved priority picks before the weekly quota", () => {
  const rank = (item) => item.id === "other" ? 0 : 1;
  assert.equal(selectClaudeAccount([account("current", 99), account("other", 30), account("best", 80)], { currentId: "current", now, rank }).id, "other");
  assert.equal(selectClaudeAccount([account("current", 99), account("other", 0), account("best", 80)], { currentId: "current", now, rank }).id, "best");
});
