// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { quotaFallbacks } from "./quota-fallback.js";
const now = Date.parse("2026-11-27T12:00:00Z");
const live = (percent) => ({ updatedAt: new Date(now).toISOString(), windows: [{ remainingPercent: percent }] });
const opts = { assistant: "claude", assistants: { codex: true, antigravity: true }, quotas: { codex: live(30), antigravity: live(0) }, now };
test("offers Codex with fresh positive quota, not an exhausted engine", () => assert.deepEqual(quotaFallbacks(opts), ["codex"]));
test("does not offer disabled, forbidden, unknown, stale, or exhausted engines", () => {
  for (const changes of [{ assistants: { codex: false } }, { assistants: { adminDisabled: ["codex"] } }, { assistants: { codex: true, disabledSubscriptions: ["codex:primary"] } }, { restrictions: { engines: [] } }, { quotas: { codex: live(0) } }, { quotas: { codex: { ...live(30), updatedAt: new Date(now - 900001).toISOString() } } }, { quotas: { codex: null } }]) assert.deepEqual(quotaFallbacks({ ...opts, ...changes }), []);
});
