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
  assert.equal(claudeAccountView({ ...account, quota: { ...account.quota, updatedAt: new Date(now + 1).toISOString() } }, now).notice, "unavailable");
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

test("deux profils sur le même login se désignent mutuellement", async () => {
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

test("un jeton que Noyau n'a pas pu renouveler s'affiche comme expiré", () => {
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
  assert.equal(read(-1), null);
  assert.equal(claudeAccountView({ ...account, quota }, now).limitResets, null);
});
