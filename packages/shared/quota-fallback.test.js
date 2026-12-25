// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaFallbacks, subscriptionKey } from "./quota-fallback.js";
const now = Date.parse("2026-11-27T12:00:00Z");
const live = (percent) => ({ updatedAt: new Date(now).toISOString(), windows: [{ remainingPercent: percent }] });
const opts = { assistant: "claude", assistants: { codex: true, antigravity: true }, quotas: { codex: live(30), antigravity: live(0) }, now };
test("offers Codex with fresh positive quota, not an exhausted engine", () => assert.deepEqual(quotaFallbacks(opts), ["codex"]));
test("does not offer disabled, forbidden, unknown, stale, or exhausted engines", () => {
  for (const changes of [{ assistants: { codex: false } }, { assistants: { adminDisabled: ["codex"] } }, { assistants: { codex: true, disabledSubscriptions: ["codex:primary"] } }, { restrictions: { engines: [] } }, { quotas: { codex: live(0) } }, { quotas: { codex: { ...live(30), updatedAt: new Date(now - 900001).toISOString() } } }, { quotas: { codex: null } }]) assert.deepEqual(quotaFallbacks({ ...opts, ...changes }), []);
});
test("a disabled extra account does not hide the engine's usual subscription", () => assert.deepEqual(quotaFallbacks({ ...opts, assistants: { codex: true, disabledSubscriptions: ["codex:codex-abc", "antigravity"] } }), ["codex"]));
test("subscription keys", () => { assert.equal(subscriptionKey("claude", "claude-1"), "claude:claude-1"); assert.equal(subscriptionKey("codex"), "codex:primary"); assert.equal(subscriptionKey("antigravity"), "antigravity"); assert.equal(subscriptionKey("antigravity", "antigravity-x"), "antigravity:antigravity-x"); });
test("Claude quotas (fiveHour/sevenDay) count like windows", () => {
  const claude = (a, b) => ({ updatedAt: new Date(now).toISOString(), fiveHour: { remainingPercent: a }, sevenDay: { remainingPercent: b } });
  assert.deepEqual(quotaFallbacks({ ...opts, assistant: "codex", assistants: { claude: true }, quotas: { claude: claude(80, 40) } }), ["claude"]);
  assert.deepEqual(quotaFallbacks({ ...opts, assistant: "codex", assistants: { claude: true }, quotas: { claude: claude(80, 0) } }), []);
});
test("a funded Claude account from the settings is offered when the usual Claude account is empty", () => {
  const claude = (a, b) => ({ updatedAt: new Date(now).toISOString(), fiveHour: { remainingPercent: a }, sevenDay: { remainingPercent: b } });
  const accounts = [{ id: "claude-a", connected: true, quota: claude(100, 0) }, { id: "claude-b", connected: true, quota: claude(63, 73) }];
  const base = { ...opts, assistant: "codex", assistants: { claude: true }, quotas: { claude: claude(100, 0), claudeAccounts: accounts } };
  assert.deepEqual(quotaFallbacks(base), ["claude:claude-b"]);
  assert.deepEqual(quotaFallbacks({ ...base, assistants: { claude: true, disabledSubscriptions: ["claude:claude-b"] } }), []);
  assert.deepEqual(quotaFallbacks({ ...base, quotas: { ...base.quotas, claudeAccounts: [accounts[0], { ...accounts[1], connected: false }] } }), []);
});
test("Antigravity is offered on the pool its default model spends, not on the one shown", () => {
  const family = (name, percent) => ({ family: name, windowMinutes: 300, remainingPercent: percent });
  const offered = (gemini, claude, defaultModel) => quotaFallbacks({ ...opts, assistants: { antigravity: true }, quotas: { antigravity: { ...live(gemini), defaultModel, families: [family("Gemini Models", gemini), family("Claude and GPT models", claude)] } } }).includes("antigravity");
  assert.equal(offered(0, 80, "Claude Opus 5.5 (Medium)"), true);
  assert.equal(offered(80, 0, "Claude Opus 5.5 (Medium)"), false);
  assert.equal(offered(80, 0, "Gemini Neon (High)"), true);
  assert.equal(offered(0, 80, "Gemini Neon (High)"), false);
});
