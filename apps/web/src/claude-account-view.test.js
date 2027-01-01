// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { claudeAccountView } from "./claude-account-view.js";
const now = Date.parse("2026-01-01T12:00:00Z");
const account = { connected: true, identityKnown: true, checkedAt: new Date(now).toISOString(), quota: { source: "usage-live", updatedAt: new Date(now).toISOString(), fiveHour: { remainingPercent: 42, resetsAt: "2026-01-01T13:00:00Z" } } };
test("shows only fresh account quota and marks duplicates without exposing identity", () => {
  assert.equal(claudeAccountView(account, now).windows[0].remainingPercent, 42);
  assert.equal(claudeAccountView({ ...account, duplicateOf: "primary" }, now).notice, "duplicate");
  assert.equal(claudeAccountView({ ...account, checkedAt: new Date(now - 900001).toISOString() }, now).windows.length, 0);
  assert.equal(claudeAccountView({ ...account, quota: { ...account.quota, updatedAt: new Date(now + 86_400_000).toISOString() } }, now).notice, "unavailable");
  assert.equal(claudeAccountView({ ...account, connected: false }, now).windows.length, 0);
  assert.equal(claudeAccountView({ ...account, quota: { ...account.quota, source: "usage-poll-throttled" } }, now).windows.length, 0);
});

test("a token Noyau could not renew shows as expired", () => {
  assert.equal(claudeAccountView({ ...account, tokenExpired: true, quota: null }, now).notice, "tokenExpired");
});

test("a signed-out account whose session was erased asks for a reconnection", () => {
  assert.equal(claudeAccountView({ ...account, connected: false, tokenExpired: true, quota: null }, now).notice, "tokenExpired");
  assert.equal(claudeAccountView({ ...account, connected: false, quota: null }, now).notice, "disconnected");
});

test("a device clock far behind the server does not show an unverified reading", () => {
  assert.equal(claudeAccountView(account, now - 3_600_000).notice, "checking");
});

const readAgo = (ageMs, windows) => ({ ...account, quota: { source: "statusline-live", updatedAt: new Date(now - ageMs).toISOString(), ...windows } });
const later = { remainingPercent: 89, resetsAt: "2026-01-05T12:00:00Z" };

test("a window whose reset has passed is not shown as an old figure", () => {
  const view = claudeAccountView(readAgo(8 * 3_600_000, { fiveHour: { remainingPercent: 100, resetsAt: null, renewed: true }, sevenDay: later }), now);
  assert.deepEqual(view.lastWindows.map((window) => window.label), ["7 j"]);
  const passed = claudeAccountView(readAgo(8 * 3_600_000, { fiveHour: { remainingPercent: 3, resetsAt: "2026-01-01T11:00:00Z" } }), now);
  assert.deepEqual(passed.lastWindows, []);
  assert.equal(passed.notice, "unavailable", "the server reads it again: nothing to explain");
});
