// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { engineCapacity, paceDecision, planSummary, windowBounds } from "./orchestrator-pacing.js";

const local = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();
const iso = (ms) => new Date(ms).toISOString();
const part = (id, dependsOn = [], state = "pending", engine = "claude") => ({ id, title: id, scope: id, dependsOn, state, engine, model: null });
const night = { mode: "window", start: "23:00", end: "07:00", maxParallel: 2 };
const cap = (engine, remainingPercent, extra = {}) => ({ engine, available: remainingPercent > 10, known: true, remainingPercent, resetsAt: null, ...extra });

test("windowBounds finds the window holding now, across midnight, or the next one", () => {
  assert.deepEqual(windowBounds(night, local(8, 1)), { startAt: local(7, 23), endAt: local(8, 7), open: true });
  assert.deepEqual(windowBounds(night, local(8, 12)), { startAt: local(8, 23), endAt: local(9, 7), open: false });
  assert.deepEqual(windowBounds({ start: "09:00", end: "12:00" }, local(8, 10)), { startAt: local(8, 9), endAt: local(8, 12), open: true });
  assert.equal(windowBounds({ start: "09:00", end: "12:00" }, local(8, 13)).startAt, local(9, 9));
});

test("engineCapacity takes the roomiest account and says when a dry quota resets", () => {
  const now = local(8, 1);
  const quotas = {
    claude: { updatedAt: iso(now - 60_000), fiveHour: { remainingPercent: 4, resetsAt: iso(local(8, 3)) }, sevenDay: { remainingPercent: 60 } },
    claudeAccounts: [{ id: "a2", connected: true, quota: { updatedAt: iso(now - 60_000), fiveHour: { remainingPercent: 70 }, sevenDay: { remainingPercent: 50 } } }],
    codex: { updatedAt: iso(now - 60_000), windows: [{ remainingPercent: 0, resetsAt: iso(local(8, 4)) }] },
  };
  assert.deepEqual(engineCapacity(quotas, "claude", { now }), { engine: "claude", available: true, known: true, fresh: true, remainingPercent: 50, resetsAt: null });
  assert.equal(engineCapacity(quotas, "codex", { now }).resetsAt, iso(local(8, 4)));
  assert.equal(engineCapacity(quotas, "codex", { now }).available, false);
  assert.deepEqual(engineCapacity({}, "antigravity", { now }), { engine: "antigravity", available: true, known: false, remainingPercent: null, resetsAt: null });
  assert.equal(engineCapacity({}, "ollama", { now }).available, true);
});

test("paceDecision waits for the window, then launches ready parts in dependency order up to the parallel limit", () => {
  const plan = { schedule: night, parts: [part("pa"), part("pb", ["pa"]), part("pc"), part("pd")] };
  assert.deepEqual(paceDecision({ plan, now: local(8, 20), capacities: { claude: cap("claude", 90) } }), { action: "wait", reason: "window", resumeAt: local(8, 23), launch: [] });
  const decision = paceDecision({ plan, now: local(8, 23, 5), capacities: { claude: cap("claude", 90) } });
  assert.deepEqual(decision.launch.map((item) => item.partId), ["pa", "pc"]);
});

test("paceDecision spreads launches over the window when quota per part is short", () => {
  const capacities = { claude: cap("claude", 30) };
  const plan = { schedule: night, lastLaunchAt: iso(local(8, 23)), parts: [part("pa", [], "running"), part("pb"), part("pc"), part("pd")] };
  const early = paceDecision({ plan, now: local(8, 23, 30), capacities });
  assert.equal(early.action, "wait");
  assert.equal(early.reason, "pace");
  assert.equal(early.resumeAt, local(8, 23) + (local(9, 7) - local(8, 23, 30)) / 3);
  const later = paceDecision({ plan, now: local(9, 2), capacities });
  assert.deepEqual(later.launch.map((item) => item.partId), ["pb"]);
  const roomy = paceDecision({ plan, now: local(8, 23, 30), capacities: { claude: cap("claude", 95) } });
  assert.deepEqual(roomy.launch.map((item) => item.partId), ["pb"]);
});

test("paceDecision falls back to another engine, or pauses until the earliest reset", () => {
  const plan = { schedule: { ...night, allowFallback: true }, parts: [part("pa"), part("pb")] };
  const dry = cap("claude", 3, { resetsAt: iso(local(9, 3)) });
  const swapped = paceDecision({ plan, now: local(9, 1), capacities: { claude: dry, codex: cap("codex", 80) } });
  assert.deepEqual(swapped.launch[0], { partId: "pa", engine: "codex", model: null, fallback: true });
  const strict = { ...plan, schedule: { ...night, allowFallback: false } };
  assert.deepEqual(paceDecision({ plan: strict, now: local(9, 1), capacities: { claude: dry, codex: cap("codex", 80) } }), { action: "pause", reason: "quota", resumeAt: local(9, 3), launch: [] });
});

test("paceDecision runs one part at a time on an engine whose quota is unread", () => {
  const plan = { schedule: { mode: "now", maxParallel: 3 }, parts: [part("pa", [], "pending", "antigravity"), part("pb", [], "pending", "antigravity")] };
  const decision = paceDecision({ plan, now: local(9, 1), capacities: { antigravity: { engine: "antigravity", available: true, known: false, remainingPercent: null } }, });
  assert.deepEqual(decision.launch.map((item) => item.partId), ["pa"]);
});

test("paceDecision finishes when nothing is ready nor running; the summary lists outcomes", () => {
  const plan = { schedule: { mode: "now" }, parts: [part("pa", [], "done"), { ...part("pb", [], "failed"), error: "tests failed" }, part("pc", ["pb"])] };
  assert.equal(paceDecision({ plan, now: local(9, 1), capacities: {} }).action, "finish");
  const summary = planSummary(plan, local(9, 7));
  assert.deepEqual(summary.done, ["pa"]);
  assert.deepEqual(summary.failed, [{ title: "pb", error: "tests failed", errorCode: null }]);
  assert.deepEqual(summary.open, [{ title: "pc", state: "pending" }]);
});

test("a Gemini part waits even when the default Antigravity family is funded", () => {
  const now = Date.now();
  const quotas = { antigravity: { updatedAt: iso(now), families: [{ family: "Gemini Models", remainingPercent: 0 }, { family: "Claude and GPT models", remainingPercent: 100 }] } };
  const antigravity = engineCapacity(quotas, "antigravity", { now });
  antigravity.pools = { gemini: engineCapacity(quotas, "antigravity", { now, model: "gemini-pro" }) };
  assert.equal(antigravity.available, true);
  const plan = { parts: [{ ...part("a", [], "pending", "antigravity"), model: "gemini-pro" }] };
  assert.equal(paceDecision({ plan, now, capacities: { antigravity } }).action, "pause");
});

test("a Claude part on Antigravity runs when the default Gemini pool is empty", () => {
  const now = Date.now();
  const quotas = { antigravity: { updatedAt: iso(now), defaultModel: "Gemini Neon (High)", families: [{ family: "Gemini Models", remainingPercent: 0 }, { family: "Claude and GPT models", remainingPercent: 100 }] } };
  const antigravity = engineCapacity(quotas, "antigravity", { now });
  antigravity.pools = { claude: engineCapacity(quotas, "antigravity", { now, model: "claude" }) };
  assert.equal(antigravity.available, false);
  const plan = { parts: [{ ...part("a", [], "pending", "antigravity"), model: "claude-opus-5-5-medium" }] };
  assert.deepEqual(paceDecision({ plan, now, capacities: { antigravity } }).launch.map((item) => item.partId), ["a"]);
});
