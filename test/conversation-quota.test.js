// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationQuotaExhausted as exhausted } from '../apps/web/src/conversation-quota.js';
const session = { agentStatus: { state: 'idle' } };
const messages = [{ direction: 'out', text: 'Usage limit reached', at: '2026-11-01T10:00:00Z' }];
test('quota warning follows resets and newer successful quota readings', () => {
  const old = { updatedAt: '2026-11-01T09:00:00Z', windows: [{ remainingPercent: 0, resetsAt: '2026-11-01T11:00:00Z' }] };
  assert.equal(exhausted({session, messages, quota: old, now: Date.parse('2026-11-01T10:30:00Z')}), true);
  assert.equal(exhausted({session, messages, quota: old, now: Date.parse('2026-11-01T11:01:00Z')}), false);
  assert.equal(exhausted({session, messages, quota: {updatedAt:'2026-11-01T10:01:00Z', windows:[{remainingPercent:50}]}}), false);
  assert.equal(exhausted({session, messages, quota: {updatedAt:'2026-11-01T09:00:00Z', windows:[{remainingPercent:50}]}}), true);
});
test('old error disappears when user retries or agent works', () => {
  assert.equal(exhausted({session, messages:[...messages,{direction:'in',text:'retry'}]}), false);
  assert.equal(exhausted({session, messages, pending:true}), false);
  assert.equal(exhausted({session:{agentStatus:{state:'working'}}, messages}), false);
});
test('live Codex terminal limit remains visible even if transcript ends with a user prompt', () => {
  assert.equal(exhausted({ session, messages:[{ direction:'in', text:'Continue' }], paneQuotaExhausted:true, pending:true }), true);
  assert.equal(exhausted({ session, messages:[{ direction:'in', text:'Continue' }], paneQuotaExhausted:false }), false);
});

test("a long answer discussing usage limits is not a limit error", () => {
  const text = `Cause trouvée : l'écran « Usage limit reached · esc to cancel » était lu comme du travail. ${"Détail. ".repeat(60)}`;
  assert.equal(exhausted({ session: { agentStatus: { state: "available" } }, messages: [{ direction: "out", text, at: new Date().toISOString() }], activity: "", quota: null }), false);
  assert.equal(exhausted({ session: { agentStatus: { state: "limited" } }, messages: [], activity: "", quota: null }), true);
  assert.equal(exhausted({ session: { agentStatus: { state: "limited" } }, messages: [{ direction: "in", text: "Continue" }], activity: "", quota: null }), true);
});

test('a fresh reading of the current account clears a stale limit banner', () => {
  const now = Date.parse('2026-11-29T19:00:00Z');
  const session = { id:'s', assistant:'claude', agentStatus:{ state:'limited' } };
  const quota = { fiveHour:{ remainingPercent:66 }, sevenDay:{ remainingPercent:73 }, updatedAt:'2026-11-29T18:59:00Z' };
  assert.equal(exhausted({ session, messages:[], quota, paneQuotaExhausted:true, now }), false);
  assert.equal(exhausted({ session, messages:[], quota:{ ...quota, updatedAt:'2026-11-29T18:40:00Z' }, paneQuotaExhausted:true, now }), true);
  assert.equal(exhausted({ session, messages:[], quota:{ ...quota, sevenDay:{ remainingPercent:0 } }, paneQuotaExhausted:true, now }), true);
  // Codex can report <= 5% remaining while already limited: must stay exhausted, never claim quota is available again.
  assert.equal(exhausted({ session: { id:'c', assistant:'codex', agentStatus:{ state:'limited' } }, messages:[], quota:{ fiveHour:{ remainingPercent:5 }, sevenDay:{ remainingPercent:60 }, updatedAt:'2026-11-29T18:59:00Z' }, paneQuotaExhausted:true, now }), true);
});

test('a quota reading taken before the limit appeared does not claim the quota is back', () => {
  const now = Date.parse('2026-12-04T10:00:10Z');
  const quota = { fiveHour:{ remainingPercent:12 }, sevenDay:{ remainingPercent:70 }, updatedAt:'2026-12-04T09:59:00Z' };
  const codex = { id:'c', assistant:'codex', agentStatus:{ state:'limited' } };
  assert.equal(exhausted({ session: codex, messages:[], quota, paneQuotaExhausted:true, paneLimitedAt: Date.parse('2026-12-04T10:00:00Z'), now }), true);
  assert.equal(exhausted({ session: codex, messages:[], quota:{ ...quota, updatedAt:'2026-12-04T10:00:05Z' }, paneQuotaExhausted:true, paneLimitedAt: Date.parse('2026-12-04T10:00:00Z'), now }), false);
});

test('Antigravity single-window fresh quota reading clears stale limited status after reset', () => {
  const now = Date.parse('2026-12-04T17:20:00Z');
  const agy = { id: 'a', assistant: 'antigravity', agentStatus: { state: 'limited' } };
  const fresh = { windows: [{ remainingPercent: 100 }], updatedAt: '2026-12-04T17:18:00Z' };
  assert.equal(exhausted({ session: agy, messages: [{ direction: 'in', text: 'Continue', at: '2026-12-04T17:05:00Z' }], quota: fresh, now }), false);
  assert.equal(exhausted({ session: agy, messages: [], quota: { windows: [{ remainingPercent: 0 }], updatedAt: '2026-12-04T17:18:00Z' }, now }), true);
});
