// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { claudeAccountView, visibleClaudeAccounts, currentClaudeAccountOption } from "./claude-account-view.js";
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


test("hides only a verified duplicate primary profile without removing configured profiles", () => {
  const primary = { id: "primary" };
  const extra = { id: "extra", connected: true, identityKnown: true, duplicateOf: "primary" };
  const other = { id: "other", connected: true, identityKnown: true, duplicateOf: "primary" };
  assert.deepEqual(visibleClaudeAccounts([primary, extra, other]), [extra, other]);
  assert.deepEqual(visibleClaudeAccounts([primary, { ...extra, identityKnown: false }]).map((x) => x.id), ["primary", "extra"]);
  assert.deepEqual(visibleClaudeAccounts([primary, { ...extra, connected: false }]).map((x) => x.id), ["primary", "extra"]);
  assert.deepEqual(visibleClaudeAccounts([primary, { ...extra, duplicateOf: null }]).map((x) => x.id), ["primary", "extra"]);
});


test("identifies the active primary login as its verified named profile", () => {
  const accounts = [{ id: "primary" }, { id: "first", connected: true, identityKnown: true, duplicateOf: "primary" }, { id: "second", connected: true, identityKnown: true, duplicateOf: null }];
  assert.equal(currentClaudeAccountOption(accounts, null), "first");
  assert.equal(currentClaudeAccountOption(accounts, "first"), "first");
  assert.equal(currentClaudeAccountOption(accounts, "second"), "second");
  const unknown = [accounts[0], { ...accounts[1], identityKnown: false }, accounts[2]];
  assert.equal(currentClaudeAccountOption(unknown, null), "primary");
});

test("two profiles on the same login point to each other", async () => {
  const { sameClaudeAccountAs } = await import("./claude-account-view.js");
  const accounts = [
    { id: "primary", connected: true, identityKnown: true, duplicateOf: null },
    { id: "a", connected: true, identityKnown: true, duplicateOf: "primary" },
    { id: "b", connected: true, identityKnown: true, duplicateOf: "primary" },
    { id: "c", connected: true, identityKnown: true, duplicateOf: null },
  ];
  const visible = visibleClaudeAccounts(accounts);
  assert.equal(sameClaudeAccountAs(visible, visible[0]), "Claude 2");
  assert.equal(sameClaudeAccountAs(visible, visible[1]), "Claude 1");
  assert.equal(sameClaudeAccountAs(visible, visible[2]), null);
});

test("a token Noyau could not renew shows as expired", () => {
  assert.equal(claudeAccountView({ ...account, tokenExpired: true, quota: null }, now).notice, "tokenExpired");
});

test("a signed-out account whose session was erased asks for a reconnection", () => {
  assert.equal(claudeAccountView({ ...account, connected: false, tokenExpired: true, quota: null }, now).notice, "tokenExpired");
  assert.equal(claudeAccountView({ ...account, connected: false, quota: null }, now).notice, "disconnected");
});

test("status line updates cannot extend the lifetime of a grant reading", () => {
  const limitResets = { left: 2, grants: [{ id: "one", left: 1 }, { id: "expired", left: 1, endsAt: new Date(now).toISOString() }] };
  const quota = { ...account.quota, limitResets, source: "statusline-live" };
  const read = (ageMs) => claudeAccountView({ ...account, quota: { ...quota, limitResetsUpdatedAt: new Date(now - ageMs).toISOString() } }, now).limitResets;
  assert.equal(read(1000).left, 1);
  assert.equal(read(900001), null);
  assert.equal(read(-3000).left, 1);
  assert.equal(read(-86_400_000), null);
  assert.equal(claudeAccountView({ ...account, quota }, now).limitResets, null);
});

// The server stamps both dates; the device reading them may run a little early or late.
for (const skewMs of [-60_000, -3_000, 3_000, 60_000]) {
  test(`a device clock ${Math.abs(skewMs) / 1000} s ${skewMs < 0 ? "behind" : "ahead"} still shows the reading`, () => {
    const view = claudeAccountView(account, now + skewMs);
    assert.equal(view.notice, null);
    assert.equal(view.windows[0].remainingPercent, 42);
  });
}

test("a device clock far behind the server does not show an unverified reading", () => {
  assert.equal(claudeAccountView(account, now - 3_600_000).notice, "checking");
});

const readAgo = (ageMs, windows) => ({ ...account, quota: { source: "statusline-live", updatedAt: new Date(now - ageMs).toISOString(), ...windows } });
const later = { remainingPercent: 89, resetsAt: "2026-01-05T12:00:00Z" };

for (const [label, ageMs] of [["6 h 06", 366 * 60_000], ["3 days", 72 * 3_600_000]]) {
  test(`a reading ${label} old is kept apart with its age, never as current quota`, () => {
    const view = claudeAccountView(readAgo(ageMs, { sevenDay: later }), now);
    assert.deepEqual(view.windows, []);
    assert.equal(view.lastWindows[0].remainingPercent, 89);
    assert.equal(view.readAgeMs, ageMs);
    assert.equal(view.notice, "old");
  });
}

test("a window whose reset has passed is not shown as an old figure", () => {
  const view = claudeAccountView(readAgo(8 * 3_600_000, { fiveHour: { remainingPercent: 100, resetsAt: null, renewed: true }, sevenDay: later }), now);
  assert.deepEqual(view.lastWindows.map((window) => window.label), ["7 j"]);
  const passed = claudeAccountView(readAgo(8 * 3_600_000, { fiveHour: { remainingPercent: 3, resetsAt: "2026-01-01T11:00:00Z" } }), now);
  assert.deepEqual(passed.lastWindows, []);
  assert.equal(passed.notice, "unavailable", "the server reads it again: nothing to explain");
});

test("a read under way keeps the last figures, and says so only when none is current", () => {
  const old = claudeAccountView({ ...readAgo(8 * 3_600_000, { sevenDay: later }), reading: true }, now);
  assert.deepEqual([old.notice, old.isReading, old.lastWindows.length], ["reading", true, 1]);
  const current = claudeAccountView({ ...readAgo(11 * 60_000, { sevenDay: later }), reading: true }, now);
  assert.deepEqual([current.notice, current.isReading, current.windows.length], [null, true, 1]);
});

test("a failed read is said with the age of the figures kept", () => {
  const view = claudeAccountView({ ...readAgo(11 * 60_000, { sevenDay: later }), readFailed: true }, now);
  assert.deepEqual([view.notice, view.readAgeMs, view.windows.length], ["readFailed", 11 * 60_000, 1]);
  const never = claudeAccountView({ ...account, quota: null, readFailed: true }, now);
  assert.deepEqual([never.notice, never.readAgeMs], ["readFailed", null]);
});
