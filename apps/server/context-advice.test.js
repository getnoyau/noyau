// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { contextAdvice, contextAlerts, optimizeCommand, supportsOptimize } from "./context-advice.js";
import { ContextAutoFresh } from "./context-autofresh.js";
import { parseFreshClaudeUsage } from "./usage.js";

const session = (id, assistant, contextPercent, extra = {}) => ({ id, name: id, assistant, usage: contextPercent === null ? null : { contextPercent, ...extra } });

test("the level follows how much context is left", () => {
  assert.equal(contextAdvice(session("a", "claude", 80)).level, "ok");
  assert.equal(contextAdvice(session("a", "claude", 50)).level, "watch");
  assert.equal(contextAdvice(session("a", "claude", 25)).level, "warn");
  assert.equal(contextAdvice(session("a", "claude", 12)).level, "critical");
  assert.equal(contextAdvice(session("a", "claude", 0)).action, "fresh");
  assert.equal(contextAdvice(session("a", "claude", 10)).action, "clear");
  assert.equal(contextAdvice(session("a", "claude", 30)).action, "compact");
});

test("an agent with no measure or no command advises nothing", () => {
  assert.equal(contextAdvice(session("a", "shell", 10)), null);
  assert.equal(contextAdvice(session("a", "claude", null)), null);
  assert.equal(contextAdvice(null), null);
});

test("alerts list the most saturated agents first", () => {
  const alerts = contextAlerts([
    session("sain", "claude", 90),
    session("moyen", "codex", 40),
    session("plein", "codex", 8),
    session("terminal", "shell", 2),
  ]);
  assert.deepEqual(alerts.map((alert) => alert.sessionId), ["plein", "moyen"]);
  assert.equal(alerts[0].id, "plein:critical");
  assert.equal(alerts[0].assistant, "codex");
});

test("each agent has its own reset command", () => {
  assert.equal(optimizeCommand("codex", "clear"), "/new");
  assert.equal(optimizeCommand("claude", "clear"), "/clear");
  assert.equal(optimizeCommand("claude", "compact"), "/compact");
  assert.equal(supportsOptimize("shell"), false);
  assert.throws(() => optimizeCommand("shell", "compact"), { publicCode: "optimization-unsupported" });
  assert.throws(() => optimizeCommand("claude", "boom"), { publicCode: "optimization-mode-invalid" });
});

test("an unknown number of remaining tokens is not a full context", () => {
  // New Claude agent before its first answer (window not known yet), and Codex read from its screen.
  for (const [assistant, percent] of [["claude", 100], ["codex", 80]]) {
    const advice = contextAdvice(session("a", assistant, percent, { remainingTokens: null }));
    assert.equal(advice.level, "ok", assistant);
    assert.equal(advice.remainingTokens, null);
  }
  assert.equal(contextAdvice(session("a", "claude", 60, { remainingTokens: 0 })).level, "saturated");
  assert.equal(contextAdvice(session("a", "claude", 4, { remainingTokens: null })).level, "saturated");
});

test("a Claude agent just cleared, window still unknown, is not restarted by itself", async () => {
  const entry = { assistant: "claude", agentSessionId: "s", transcriptPath: "/p/s.jsonl" };
  const usage = parseFreshClaudeUsage('{"type":"user","message":{"content":"/clear"}}\n', null);
  const launched = [];
  const autoFresh = new ContextAutoFresh({
    store: { get: () => entry, set: async () => {} }, list: async () => [], measure: async () => usage, blocker: async () => false,
    fresh: async (id) => { launched.push(id); }, log: {},
  });
  await autoFresh.check({ id: "a" });
  assert.equal(usage.remainingTokens, null);
  assert.deepEqual(launched, []);
});
