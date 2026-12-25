// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { quotaExhausted } from "../../packages/shared/quota-fallback.js";
import { AgentCommunicationService } from "./agent-tools.js";
import { chooseEngine } from "./engine-quota-choice.js";

const probeOf = (states) => (engine) => states[engine] || { exhausted: false };

test("no engine given: first engine with quota in codex > claude > antigravity order", async () => {
  assert.deepEqual(await chooseEngine({ probe: probeOf({}) }), { engine: "codex" });
  assert.deepEqual(await chooseEngine({ probe: probeOf({ codex: { exhausted: true } }) }), { engine: "claude" });
  assert.deepEqual(await chooseEngine({ probe: probeOf({ codex: { exhausted: true }, claude: { exhausted: false, accountId: "acct-2" } }) }), { engine: "claude", accountId: "acct-2" });
  assert.deepEqual(await chooseEngine({ probe: probeOf({ codex: { exhausted: true }, claude: { exhausted: true } }) }), { engine: "antigravity" });
  assert.deepEqual(await chooseEngine({ allowed: (engine) => engine !== "codex", probe: probeOf({}) }), { engine: "claude" });
});

test("unknown quota counts as available, and a failing probe does not block", async () => {
  assert.deepEqual(await chooseEngine({ probe: () => null }), { engine: "codex" });
  assert.deepEqual(await chooseEngine({ probe: async () => { throw new Error("offline"); } }), { engine: "codex" });
});

test("given engine exhausted: falls back to the next engine with quota and says so", async () => {
  const choice = await chooseEngine({ requested: "claude", probe: probeOf({ claude: { exhausted: true } }) });
  assert.deepEqual(choice, { engine: "codex", fallback: { from: "claude", to: "codex", reason: "claude quota exhausted" } });
  const funded = await chooseEngine({ requested: "claude", probe: probeOf({ claude: { exhausted: false, accountId: "acct-2" } }) });
  assert.deepEqual(funded, { engine: "claude", accountId: "acct-2" });
});

test("strict keeps the given engine even when exhausted, and never probes", async () => {
  let probed = false;
  const choice = await chooseEngine({ requested: "claude", strict: true, probe: () => { probed = true; return { exhausted: true }; } });
  assert.deepEqual(choice, { engine: "claude" });
  assert.equal(probed, false);
});

test("every engine exhausted: keeps the requested or preferred engine and reports it", async () => {
  const all = probeOf({ codex: { exhausted: true }, claude: { exhausted: true }, antigravity: { exhausted: true } });
  assert.deepEqual(await chooseEngine({ probe: all }), { engine: "codex", allExhausted: true });
  assert.deepEqual(await chooseEngine({ requested: "antigravity", probe: all }), { engine: "antigravity", allExhausted: true });
});

test("engines without a quota (shell, generic) pass through untouched", async () => {
  assert.deepEqual(await chooseEngine({ requested: "shell", probe: () => ({ exhausted: true }) }), { engine: "shell" });
});

test("quotaExhausted: 0 % until the reset, unknown or stale readings are not exhausted", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const old = "2026-12-08T09:00:00Z";
  assert.equal(quotaExhausted({ updatedAt: old, fiveHour: { remainingPercent: 0, resetsAt: "2026-12-08T13:00:00Z" } }, now), true);
  assert.equal(quotaExhausted({ updatedAt: old, fiveHour: { remainingPercent: 0, resetsAt: "2026-12-08T11:00:00Z" } }, now), false);
  assert.equal(quotaExhausted({ updatedAt: old, windows: [{ remainingPercent: 0 }] }, now), false);
  assert.equal(quotaExhausted({ updatedAt: "2026-12-08T11:55:00Z", windows: [{ remainingPercent: 0 }] }, now), true);
  assert.equal(quotaExhausted({ updatedAt: "2026-12-08T11:55:00Z", windows: [{ remainingPercent: 40 }] }, now), false);
  assert.equal(quotaExhausted(null, now), false);
});

function serviceWith(states, { allowed = () => true } = {}) {
  const calls = [];
  const tmux = { async create(options) { calls.push(options); return { id: `noyau-${options.assistant}-1`, name: options.name, assistant: options.assistant, projectId: null, cwd: options.cwd, yolo: true, agentState: "working" }; } };
  const service = new AgentCommunicationService({ tmux, engineQuota: { probe: probeOf(states), allowed } });
  return { service, calls };
}

test("create: picks a funded Claude account and reports the fallback", async () => {
  const { service, calls } = serviceWith({ codex: { exhausted: true }, claude: { exhausted: false, accountId: "acct-2" } });
  const result = await service.create({ name: "Helper", assistant: "codex", model: "gpt-5.5", cwd: process.cwd(), prompt: "x", pickByQuota: true });
  assert.equal(calls[0].assistant, "claude");
  assert.equal(calls[0].claudeAccountId, "acct-2");
  assert.equal(calls[0].model, null);
  assert.deepEqual(result.engineFallback, { from: "codex", to: "claude", reason: "codex quota exhausted" });
});

test("create: strict, internal callers and all-exhausted keep the engine", async () => {
  const exhausted = { codex: { exhausted: true }, claude: { exhausted: true }, antigravity: { exhausted: true } };
  const strict = serviceWith({ claude: { exhausted: true } });
  const kept = await strict.service.create({ name: "A", assistant: "claude", cwd: process.cwd(), pickByQuota: true, engineStrict: true });
  assert.equal(strict.calls[0].assistant, "claude");
  assert.equal(kept.engineFallback, undefined);
  const internal = serviceWith({ claude: { exhausted: true } });
  await internal.service.create({ name: "B", assistant: "claude", cwd: process.cwd() });
  assert.equal(internal.calls[0].assistant, "claude");
  const none = serviceWith(exhausted);
  const result = await none.service.create({ name: "C", cwd: process.cwd(), pickByQuota: true });
  assert.equal(none.calls[0].assistant, "codex");
  assert.match(result.engineNote, /out of quota/);
});

test("quota service probe: primary first, then a funded account, live Claude readings only", async () => {
  const { createQuotaSwitchService } = await import("./quotas/quota-switch-service.js");
  const now = new Date().toISOString();
  const resets = new Date(Date.now() + 3_600_000).toISOString();
  const empty = { updatedAt: now, fiveHour: { remainingPercent: 0, resetsAt: resets }, sevenDay: { remainingPercent: 50 } };
  const full = { updatedAt: now, fiveHour: { remainingPercent: 80 }, sevenDay: { remainingPercent: 60 } };
  let claude = [];
  let codexPrimary = null;
  let codexAccounts = [];
  const service = createQuotaSwitchService({
    adminDisabledEngines: () => [],
    claudeAccountQuotas: { snapshot: () => claude, view: () => [] },
    codexAccountRoutes: { snapshot: async () => codexAccounts },
    engineAccountRoutes: {},
    installedAssistants: {},
    providerState: { get: (key) => key === "codex" ? codexPrimary : key === "antigravity" ? { updatedAt: now, families: [{ family: "Gemini Models", remainingPercent: 0 }, { family: "Claude and GPT models", remainingPercent: 100 }] } : null },
    subscriptions: { enabled: () => true, disabledKeys: () => [], mode: () => "account", manualPlan: () => null },
    primaryProfileId: "owner",
  });
  claude = [{ id: "primary", connected: true, quota: { ...empty, source: "usage-live" } }, { id: "acct-2", connected: true, quota: { ...full, source: "usage-live" } }];
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false, accountId: "acct-2" });
  claude = [{ id: "primary", connected: true, quota: { ...empty, source: "session" } }];
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false });
  claude = [{ id: "primary", connected: true, quota: { ...empty, source: "usage-live" } }];
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: true });
  codexPrimary = { source: "live", updatedAt: now, windows: [{ remainingPercent: 0, resetsAt: resets }] };
  codexAccounts = [{ id: "work", connected: true, quota: { updatedAt: now, windows: [{ remainingPercent: 30 }] } }];
  assert.deepEqual(await service.engineQuota("codex"), { exhausted: false, accountId: "work" });
  codexAccounts = [];
  assert.deepEqual(await service.engineQuota("codex"), { exhausted: true });
  assert.deepEqual(await service.engineQuota("antigravity"), { exhausted: false });
  assert.deepEqual(await service.engineQuota("antigravity", { model: "claude-opus" }), { exhausted: false });
  assert.deepEqual(await service.engineQuota("antigravity", { model: "gemini-pro" }), { exhausted: true });
  assert.equal(service.hostQuotas("owner", null).antigravity.windows[0].remainingPercent, 0, "the card shows Gemini while Claude decides for agents without a model");
});

test("team: a member's own strict engine is kept, the others fall back and report it", async () => {
  const { service, calls } = serviceWith({ claude: { exhausted: true } });
  const result = await service.createTeam({ topic: "Checkout", assistant: "claude", pickByQuota: true, members: [{ name: "Front", assistant: "claude" }, { name: "Tests", assistant: "claude", engineStrict: true }] });
  assert.deepEqual(calls.map((call) => call.assistant), ["codex", "claude"]);
  assert.deepEqual(result.agents[0].engineFallback, { from: "claude", to: "codex", reason: "claude quota exhausted" });
  assert.equal(result.agents[1].engineFallback, undefined);
});

test("quota service probe: a limit screen marks its account exhausted, and a session-rewritten Codex reading still counts", async () => {
  const { createQuotaSwitchService } = await import("./quotas/quota-switch-service.js");
  const resets = new Date(Date.now() + 3_600_000).toISOString();
  const screens = { "noyau-codex-1": "■ You've hit your usage limit. Upgrade to Pro or try again at 6:09 PM.", "noyau-claude-2": "? for shortcuts" };
  const metadata = { "noyau-codex-1": {}, "noyau-claude-2": { claudeAccountId: null } };
  let codexReading = null;
  const service = createQuotaSwitchService({
    adminDisabledEngines: () => [],
    claudeAccountQuotas: { snapshot: () => [{ id: "primary", connected: true, quota: null }] },
    codexAccountRoutes: { snapshot: async () => [] },
    engineAccountRoutes: {},
    installedAssistants: {},
    providerState: { get: (key) => key === "codex" ? codexReading : null },
    subscriptions: { enabled: () => true, disabledKeys: () => [], mode: () => "account" },
    primaryProfileId: "owner",
    store: { get: (id) => metadata[id] || null },
    tmux: { list: async () => [{ id: "noyau-codex-1", managed: true, assistant: "codex" }, { id: "noyau-claude-2", managed: true, assistant: "claude" }], captureVisible: async (id) => screens[id] || "" },
  });
  assert.deepEqual(await service.engineQuota("codex"), { exhausted: true });
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false });
  screens["noyau-codex-1"] = "? for shortcuts";
  assert.deepEqual(await service.engineQuota("codex"), { exhausted: false });
  codexReading = { source: "session", updatedAt: new Date().toISOString(), windows: [{ remainingPercent: 100 }, { remainingPercent: 0, resetsAt: resets }] };
  assert.deepEqual(await service.engineQuota("codex"), { exhausted: true });
});

test("saved priority: rows of engine and account, in order, skipping the exhausted and the failing", async () => {
  const states = { "claude:b": { exhausted: true }, "codex:primary": { exhausted: false }, "claude:a": { exhausted: false, accountId: "a" } };
  const probe = (engine, account) => (account ? states[`${engine}:${account}`] : { exhausted: false }) || { exhausted: false };
  const order = [{ engine: "claude", account: "b" }, { engine: "claude", account: "a" }, { engine: "codex", account: "primary" }];
  assert.deepEqual(await chooseEngine({ order, probe }), { engine: "claude", accountId: "a" });
  states["claude:a"] = { exhausted: true };
  assert.deepEqual(await chooseEngine({ order, probe }), { engine: "codex" });
  assert.deepEqual(await chooseEngine({ order, probe, skip: { codex: "codex: not found" } }), { engine: "claude", allExhausted: true });
  assert.deepEqual(await chooseEngine({ order: [...order, "antigravity"], probe, skip: { codex: "codex: not found" } }),
    { engine: "antigravity", fallback: { from: "codex", to: "antigravity", reason: "engine failed to start: codex: not found" } });
  assert.deepEqual(await chooseEngine({ order, probe, allowed: (engine) => engine !== "codex" }), { engine: "claude", allExhausted: true });
  // A named engine still wins; strict never looks at the order.
  assert.deepEqual(await chooseEngine({ requested: "codex", order, probe }), { engine: "codex" });
});

test("create: follows the saved priority and probes each row's account", async () => {
  const calls = [], probes = [];
  const tmux = { async create(options) { calls.push(options); return { id: `noyau-${options.assistant}-1`, name: options.name, assistant: options.assistant, projectId: null, cwd: options.cwd, yolo: true, agentState: "working" }; } };
  const engineQuota = {
    allowed: () => true,
    priority: (profileId) => profileId === "owner" ? [{ engine: "claude", account: "late" }, { engine: "codex", account: "primary" }] : null,
    probe: (engine, context) => { probes.push([engine, context.account || null]); return engine === "claude" ? { exhausted: false, accountId: context.account } : { exhausted: false }; },
  };
  const service = new AgentCommunicationService({ tmux, engineQuota });
  await service.create({ name: "A", cwd: process.cwd(), pickByQuota: true, profileId: "owner" });
  assert.equal(calls[0].assistant, "claude");
  assert.equal(calls[0].claudeAccountId, "late");
  assert.deepEqual(probes, [["claude", "late"]]);
  await service.create({ name: "B", cwd: process.cwd(), pickByQuota: true, profileId: "other" });
  assert.equal(calls[1].assistant, "codex");
});

test("quota service: one row's account, the saved order inside an engine, and the next engine on quota", async () => {
  const { createQuotaSwitchService } = await import("./quotas/quota-switch-service.js");
  const now = new Date().toISOString();
  const resets = new Date(Date.now() + 3_600_000).toISOString();
  const live = (left) => ({ source: "usage-live", updatedAt: now, fiveHour: { remainingPercent: left, ...(left ? {} : { resetsAt: resets }) }, sevenDay: { remainingPercent: 50 } });
  let order = null;
  const claude = [{ id: "primary", connected: true, quota: live(90) }, { id: "a", connected: true, identity: "a", quota: live(80) }, { id: "b", connected: true, identity: "b", quota: live(20) }];
  const service = createQuotaSwitchService({
    adminDisabledEngines: () => [],
    canUseSubscription: () => true,
    claudeAccountQuotas: { snapshot: () => claude },
    codexAccountRoutes: { snapshot: async () => [] },
    engineAccountRoutes: {},
    installedAssistants: {},
    providerState: { get: (key) => key === "codex" ? { source: "live", updatedAt: now, windows: [{ remainingPercent: 70 }] } : null },
    subscriptions: { enabled: () => true, disabledKeys: () => [], mode: () => "engine", priority: () => order },
    primaryProfileId: "owner",
  });
  assert.deepEqual(await service.engineQuota("claude", { account: "b" }), { exhausted: false, accountId: "b" });
  assert.deepEqual(await service.engineQuota("claude", { account: "gone" }), { exhausted: true });
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false });
  order = ["claude:b", "claude:primary", "claude:a"];
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false, accountId: "b" });
  claude[2].quota = live(0);
  assert.deepEqual(await service.engineQuota("claude"), { exhausted: false });
  // Switching an Antigravity agent: built-in order takes Codex; a saved order puts the Claude account first.
  const session = { id: "s", assistant: "antigravity" };
  order = null;
  assert.deepEqual(await service.quotaEngineTarget(session, {}), { target: "codex" });
  order = ["claude:a", "codex:primary"];
  assert.deepEqual(await service.quotaEngineTarget(session, {}), { target: "claude", claudeAccountId: "a" });
  order = ["codex:primary", "claude:a"];
  assert.deepEqual(await service.quotaEngineTarget(session, {}), { target: "codex" });
});

test("an idle Claude account is measured before another engine is preferred to it", async () => {
  const { createQuotaSwitchService } = await import("./quotas/quota-switch-service.js");
  const at = (age) => ({ source: "usage-live", updatedAt: new Date(Date.now() - age).toISOString(), fiveHour: { remainingPercent: 80 }, sevenDay: { remainingPercent: 60 } });
  let claude = [{ id: "acct-2", connected: true, quota: at(3 * 3_600_000) }], measured = 0;
  const service = createQuotaSwitchService({
    adminDisabledEngines: () => [],
    claudeAccountQuotas: { snapshot: () => claude, refreshToChoose: async () => { measured += 1; claude = [{ ...claude[0], quota: at(0) }]; } },
    installedAssistants: {},
    providerState: { get: () => null },
    subscriptions: { enabled: () => true, disabledKeys: () => [], mode: () => "engine" },
    primaryProfileId: "owner",
  });
  assert.deepEqual(await service.reviewerEngines({ assistant: "codex" }), ["claude:acct-2"]);
  await service.reviewerEngines({ assistant: "codex" });
  assert.equal(measured, 1, "a recent reading is used as is");
});
