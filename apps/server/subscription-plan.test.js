// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseAntigravityUsage } from "./antigravity-quota.js";
import { ClaudeQuotaService } from "./claude-quota.js";
import { CodexQuotaService, parseCodexRateLimitResponse } from "./codex-quota.js";
import { registerCodexAccountRoutes } from "./codex-account-routes.js";
import { claudePlan, codexPlanFromAuth, codexPlanFromRateLimits, planBadge, planText, readCodexHomePlan, registryPlan } from "./subscription-plan.js";

// Unsigned fake id token: only the payload matters, no real secret anywhere.
const fakeIdToken = (claims) => ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "c2ln"].join(".");
const codexAuth = (plan) => ({ auth_mode: "chatgpt", tokens: { id_token: fakeIdToken({ "https://api.openai.com/auth": { chatgpt_plan_type: plan } }), access_token: "fake-access", refresh_token: "fake-refresh" } });

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("planBadge normalizes ids, refuses unknown or unsafe values", () => {
  assert.deepEqual(planBadge("max_5x"), { id: "max_5x", label: "Max 5x" });
  assert.deepEqual(planBadge("Google AI Pro"), { id: "google_ai_pro", label: "Google Ai Pro" });
  assert.deepEqual(planBadge("pro", "Pro+"), { id: "pro", label: "Pro+" });
  for (const value of [null, "", "unknown", "<script>", "a".repeat(41)]) assert.equal(planBadge(value), null);
  assert.equal(planText("Max 5x"), "Max 5x");
  assert.equal(planText({ id: "pro", label: "Pro" }), "Pro");
  assert.equal(planText(null), null);
});

test("Claude: organization profile first, then auth status, then credentials", () => {
  assert.deepEqual(claudePlan({ status: { planTier: "max_5x" }, profile: { organizationType: "claude_pro" } }), { id: "pro", label: "Pro" });
  assert.deepEqual(claudePlan({ profile: { organizationType: "claude_max", organizationRateLimitTier: "default_claude_max_20x" } }), { id: "max_20x", label: "Max 20x" });
  assert.deepEqual(claudePlan({ profile: { organizationType: "claude_team" } }), { id: "team", label: "Team" });
  assert.deepEqual(claudePlan({ credentials: { subscriptionType: "max", rateLimitTier: "default_claude_max_5x" } }), { id: "max_5x", label: "Max 5x" });
  assert.deepEqual(claudePlan({ credentials: { subscriptionType: "pro" } }), { id: "pro", label: "Pro" });
  assert.equal(claudePlan({}), null);
});

test("Claude quota keeps the plan from local files and never the token", async (t) => {
  const dir = await tempDir(t, "plan-claude-");
  const credentialsFile = path.join(dir, ".credentials.json");
  await fs.writeFile(credentialsFile, JSON.stringify({ claudeAiOauth: { accessToken: "fake-token", subscriptionType: "pro", rateLimitTier: "default_claude_ai" } }));
  await fs.writeFile(path.join(dir, ".claude.json"), JSON.stringify({ oauthAccount: { organizationType: "claude_max", organizationRateLimitTier: "default_claude_max_5x" } }));
  let stored = null;
  const service = new ClaudeQuotaService({ credentialsFile, store: { get: () => stored, set: async (_key, value) => { stored = value; } }, fetchImpl: async () => ({ ok: true, json: async () => ({ five_hour: { utilization: 20, resets_at: "2026-12-01T00:00:00Z" } }) }) });
  await service.refresh();
  assert.deepEqual(stored.plan, { id: "max_5x", label: "Max 5x" });
  assert.doesNotMatch(JSON.stringify(stored), /fake-token/);
});

test("Codex: plan from the quota response, else from the local id token", async (t) => {
  assert.deepEqual(codexPlanFromRateLimits({ rateLimits: { planType: "plus" } }), { id: "plus", label: "Plus" });
  assert.deepEqual(codexPlanFromRateLimits({ rateLimitsByLimitId: { codex: { planType: "pro" } }, rateLimits: { planType: "plus" } }), { id: "pro", label: "Pro" });
  assert.deepEqual(codexPlanFromRateLimits({ plan_type: "team" }), { id: "team", label: "Team" });
  assert.deepEqual(codexPlanFromAuth(codexAuth("business")), { id: "business", label: "Business" });
  assert.equal(codexPlanFromAuth({ auth_mode: "apikey", OPENAI_API_KEY: "fake" }), null);
  assert.equal(codexPlanFromAuth({ tokens: { id_token: "not-a-jwt" } }), null);
  const home = await tempDir(t, "plan-codex-");
  await fs.writeFile(path.join(home, "auth.json"), JSON.stringify(codexAuth("pro")));
  assert.deepEqual(await readCodexHomePlan(home), { id: "pro", label: "Pro" });
  assert.equal(await readCodexHomePlan(path.join(home, "missing")), null);
});

test("Codex quota service stores the plan of the live reading or of auth.json", async () => {
  const response = { id: 2, result: { rateLimits: { planType: "plus", primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1_800_000_000 } } } };
  const saved = {};
  const store = { set: async (key, value) => { saved[key] = value; } };
  const live = new CodexQuotaService({ store, binary: "codex", readPlan: async () => { throw new Error("auth.json must not be needed"); }, read: async (_binary, { detailed }) => ({ windows: parseCodexRateLimitResponse(response), plan: detailed ? codexPlanFromRateLimits(response.result) : null }) });
  await live.refresh();
  assert.deepEqual(saved.codex.plan, { id: "plus", label: "Plus" });
  const fallback = new CodexQuotaService({ store, binary: "codex", readPlan: async () => ({ id: "pro", label: "Pro" }), read: async () => parseCodexRateLimitResponse(response) });
  await fallback.refresh();
  assert.deepEqual(saved.codex.plan, { id: "pro", label: "Pro" });
  const unknown = new CodexQuotaService({ store, binary: "codex", readPlan: async () => null, read: async () => parseCodexRateLimitResponse(response) });
  await unknown.refresh();
  assert.equal("plan" in saved.codex, false);
});

test("Codex added accounts expose the plan of their own reading", async () => {
  const routes = {};
  const app = { get: (route, handler) => { routes[`GET ${route}`] = handler; }, post() {}, patch() {}, delete() {} };
  const accounts = { list: () => [{ id: "codex-a", name: "Travail" }], inspect: async () => ({ connected: true, method: "ChatGPT", plan: { id: "plus", label: "Plus" } }), environment: () => ({}), loginCommand: () => "codex login" };
  let resolveRead;
  const api = registerCodexAccountRoutes(app, { codexAccounts: accounts, store: {}, tmux: {}, isPrimary: () => true, sessionOwned: () => true, relaunchAgent: async () => ({}), codexBinary: () => "codex", readLimits: () => new Promise((resolve) => { resolveRead = resolve; }) });
  const json = async () => { let body; await routes["GET /api/codex-accounts"]({}, { set() { return this; }, json(value) { body = value; } }, (error) => { throw error; }); return body; };
  assert.deepEqual((await json()).accounts[0].plan, { id: "plus", label: "Plus" });
  resolveRead({ windows: [{ label: "5 h", remainingPercent: 50, resetsAt: null }], plan: { id: "team", label: "Team" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual((await json()).accounts[0].plan, { id: "team", label: "Team" });
  assert.deepEqual(api.plan("codex-a"), { id: "team", label: "Team" });
});

test("Antigravity: /usage carries no plan, so no badge is invented", () => {
  const quota = parseAntigravityUsage("Gemini Models\tWeekly Limit Remaining\t96%\t2026-09-06T12:44:54Z\nGemini Models\tFive Hour Limit Remaining\t77%\t2026-08-30T17:44:54Z");
  assert.equal(quota.plan, undefined);
});

test("registry connectors declare their plan from a local file or the status output", async (t) => {
  const home = await tempDir(t, "plan-registry-");
  await fs.mkdir(path.join(home, ".tool"));
  await fs.writeFile(path.join(home, ".tool", "auth.json"), JSON.stringify({ account: { plan: "pro_plus" }, token: "fake" }));
  assert.deepEqual(await registryPlan({ plan: { file: ".tool/auth.json", field: "account.plan", labels: { pro_plus: "Pro+" } } }, { home }), { id: "pro_plus", label: "Pro+" });
  assert.equal(await registryPlan({ plan: { file: ".tool/auth.json", field: "token.missing" } }, { home }), null);
  assert.equal(await registryPlan({ plan: { file: "../outside.json", field: "plan" } }, { home }), null);
  assert.deepEqual(await registryPlan({ plan: { status: /plan:\s*(?<plan>[\w -]+)/i } }, { statusText: "Logged in as someone\nPlan: Ultra" }), { id: "ultra", label: "Ultra" });
  assert.equal(await registryPlan({ plan: { status: /plan:\s*(?<plan>\w+)/i } }, { statusText: "Logged in" }), null);
  assert.equal(await registryPlan({}, { home }), null);
});

test("engine providers attach the declared plan to a connected connector only", async (t) => {
  const { EngineProviders } = await import("./engine-providers.js");
  const home = await tempDir(t, "plan-providers-");
  const engine = { id: "tool", label: "Tool", binaries: ["tool"], login: { status: { args: ["whoami"], connected: /logged in/i, disconnected: /not logged in/i } }, plan: { status: /plan:\s*(?<plan>\w+)/i } };
  let output = "Logged in · Plan: pro";
  const providers = new EngineProviders({ registry: [engine], home, env: {}, run: async () => ({ stdout: output, stderr: "" }) });
  assert.deepEqual(await providers.authState(engine, "/bin/tool"), { state: "connected", via: "tool whoami", plan: { id: "pro", label: "Pro" } });
  output = "Not logged in";
  assert.deepEqual(await providers.authState(engine, "/bin/tool"), { state: "disconnected", via: null });
});

test("a connected engine without a detected plan shows the hand-picked one", async () => {
  const { EngineProviders } = await import("./engine-providers.js");
  const picked = { id: "google_ai_pro", label: "Google AI Pro", manual: true };
  const providers = new EngineProviders({ registry: [], manualPlan: (id) => id === "gemini" ? picked : null });
  assert.deepEqual(providers.withManualPlan("gemini", { state: "connected", via: "fichier" }), { state: "connected", via: "fichier", plan: picked });
  // A detected plan always wins, and a signed-out engine shows no badge.
  assert.deepEqual(providers.withManualPlan("gemini", { state: "connected", plan: { id: "free", label: "Gratuit" } }).plan, { id: "free", label: "Gratuit" });
  assert.equal(providers.withManualPlan("gemini", { state: "disconnected" }).plan, undefined);
  assert.equal(providers.withManualPlan("opencode", { state: "connected" }).plan, undefined);
});
