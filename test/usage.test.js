// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parseClaudeRateLimits, parseClaudeUsage, parseCodexUsage } from "../apps/server/usage.js";

test("Codex usage exposes remaining context and rate limit", () => {
  const usage = parseCodexUsage(JSON.stringify({
    type: "event_msg",
    payload: {
      type: "token_count",
      info: { last_token_usage: { input_tokens: 40_000, output_tokens: 1_000 }, model_context_window: 200_000 },
      rate_limits: { primary: { used_percent: 25, resets_at: 1_800_000_000, window_minutes: 10_080 } },
    },
  }));
  assert.equal(usage.remainingTokens, 159_000);
  assert.equal(usage.contextPercent, 80);
  assert.equal(usage.rateRemainingPercent, 75);
  assert.equal(usage.rateWindowMinutes, 10_080);
});

test("Claude statusline rate limits expose five-hour and weekly quota", () => {
  const quota = parseClaudeRateLimits({
    five_hour: { used_percentage: 31.2, resets_at: 1_800_000_000 },
    seven_day: { used_percentage: 72.8, resets_at: 1_800_500_000 },
  });
  assert.equal(quota.fiveHour.remainingPercent, 69);
  assert.equal(quota.sevenDay.remainingPercent, 27);
  assert.equal(quota.fiveHour.resetsAt, "2027-01-15T08:00:00.000Z");
  const apiQuota = parseClaudeRateLimits({ five_hour: { utilization: 0.42, resets_at: "2027-01-15T08:00:00Z" } });
  assert.equal(apiQuota.fiveHour.remainingPercent, 58);
  const oauthQuota = parseClaudeRateLimits({
    five_hour: { utilization: 1.0, resets_at: "2026-09-04T08:59:59.934464+00:00" },
    seven_day: { utilization: 45.0, resets_at: "2026-09-06T00:59:59.934488+00:00" },
    limits: [
      { kind: "session", group: "session", percent: 1, resets_at: "2026-09-04T08:59:59.934464+00:00" },
      { kind: "weekly_all", group: "weekly", percent: 45, resets_at: "2026-09-06T00:59:59.934488+00:00" },
    ],
  });
  assert.equal(oauthQuota.fiveHour.remainingPercent, 99);
  assert.equal(oauthQuota.sevenDay.remainingPercent, 55);
});

test("Claude: without the real window size there is no percentage, so no false saturation", () => {
  const line = JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-5", usage: { input_tokens: 5, cache_read_input_tokens: 400000, output_tokens: 10 } } });
  const unknown = parseClaudeUsage(line, null);
  assert.equal(unknown.contextPercent, null);
  assert.equal(unknown.remainingTokens, null);
  const known = parseClaudeUsage(line, 1_000_000);
  assert.equal(known.contextWindow, 1_000_000);
  assert.equal(known.contextPercent, 60);
});
