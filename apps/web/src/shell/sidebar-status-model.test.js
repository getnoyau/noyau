// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { DONE_WINDOW_MS, engineQuotas, isJustDone, waitingAsks } from "./sidebar-status-model.js";

const codex = (remainingPercent) => ({ windows: [{ label: "5 h", windowMinutes: 300, remainingPercent }] });

test("the gauge lists enabled engines that have a reading", () => {
  const quotas = { claude: { fiveHour: { remainingPercent: 64 }, sevenDay: { remainingPercent: 81 } }, codex: codex(12.4) };
  assert.deepEqual(engineQuotas(quotas, {}), [{ id: "claude", percent: 64 }, { id: "codex", percent: 12 }]);
  assert.deepEqual(engineQuotas(quotas, { codex: false }), [{ id: "claude", percent: 64 }]);
  assert.deepEqual(engineQuotas({ codex: codex(null) }, {}), []);
  assert.deepEqual(engineQuotas(null, null), []);
});

test("an engine shows its account with the most quota left", () => {
  assert.deepEqual(engineQuotas({ codex: codex(5), codexAccounts: [codex(70)] }, {}), [{ id: "codex", percent: 70 }]);
});

test("the card keeps approvals and questions, latest first", () => {
  const session = (id, state) => ({ id, agentStatus: { state } });
  const ask = (sessionId, kind, at) => ({ source: "agent", item: { sessionId, kind, at } });
  const sessions = [session("a", "waiting"), session("b", "available"), session("c", "working"), session("d", "limited"), session("e", "waiting")];
  const needs = [ask("a", "prompt", "2026-01-01T10:00:00Z"), ask("b", "question", "2026-01-01T11:00:00Z"), ask("c", "plan", "2026-01-01T12:00:00Z"), ask("d", "limit", "2026-01-01T12:00:00Z"), ask("gone", "prompt", null), ask("e", "plan", null), { source: "feed", item: { id: "f" } }];
  assert.deepEqual(waitingAsks(needs, sessions, null).map((item) => item.sessionId), ["b", "a", "e"]);
  assert.deepEqual(waitingAsks(needs, sessions, "b").map((item) => item.sessionId), ["a", "e"]);
});

test("just done: idle with recent activity", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const session = (state, ago) => ({ agentStatus: { state }, activityAt: new Date(now - ago).toISOString() });
  assert.equal(isJustDone(session("available", 60_000), now), true);
  assert.equal(isJustDone(session("available", DONE_WINDOW_MS), now), false);
  assert.equal(isJustDone(session("working", 60_000), now), false);
  assert.equal(isJustDone({ agentStatus: { state: "available" } }, now), false);
});
