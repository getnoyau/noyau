// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AutonomousAgents, AUTONOMY_POLICY } from "../apps/server/autonomous-agents.js";
import { newAutonomy } from "../apps/server/autonomy.js";

const START = Date.parse("2026-11-02T10:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function fakeEstimator(state) {
  return {
    get lastPassAt() { return state.passAt(); },
    measure: () => (state.measure === null ? { status: "unmeasurable", reason: "no-quota" } : { status: "ok", percent: state.measure, tokens: 1000, messages: 3, resetsAt: "2026-11-08T00:00:00Z" }),
    snapshot: () => ({ claude: { fresh: state.tokens, cached: 0, messages: 0 }, codex: { fresh: 0, cached: 0, messages: 0 } }),
    cycleUsage: (autonomy, before, provider) => ({ fresh: state.tokens - before[provider].fresh, cached: 0, messages: 2 }),
    usageToPercent: () => 0.5,
    missionEstimate: () => ({ status: "pending" }),
    estimate: () => ({ status: "pending" }),
    refresh: async () => {},
  };
}

function harness({ mission = {}, measure = 1, entry = {}, cycleBusy = null } = {}) {
  const clock = { now: START };
  const autonomy = newAutonomy({ mission: { text: "Gère les backlinks", cadenceHours: 24, budget: { claude: 5, codex: 5 }, ...mission } }, START, { firstCycleAt: START });
  const store = memoryStore({ "noyau-a": { name: "Veille", assistant: "claude", agentId: "noyau-a", cwd: "/tmp", projectId: "p1", profileId: "me", autoRestore: true, autonomy, ...entry } });
  const state = { busy: false, measure, tokens: 100, live: true, cycles: [], submitted: [], notified: [], failCycle: null, cycleBusy, passAt: () => clock.now + 1 };
  const service = new AutonomousAgents({
    store, now: () => clock.now, log: {},
    tmux: { list: async () => (state.live ? [{ id: "noyau-a" }] : []), submit: async (id, text) => { state.submitted.push(text); }, restoreOne: async () => { state.live = true; }, restartAgent: async () => {} },
    estimator: fakeEstimator(state),
    agentBusy: async () => state.busy,
    cycleBusy: async () => state.cycleBusy,
    notify: async (target, title, body) => { state.notified.push({ title, body }); },
    journal: async () => ({ path: "/data/mission-journals/noyau-a.md", oversized: false }),
    ensureBoard: async () => {},
    lastAnswer: async () => "Fait : audit. Résultat : 3 liens. Suite : relance.",
    freshStart: async (id, text) => { if (state.failCycle) throw new Error(state.failCycle); state.cycles.push(text); },
    policy: { ...AUTONOMY_POLICY },
  });
  const advance = async (minutes = 0) => { clock.now += minutes * MIN; await service.tick(); await service.lastDelivery; };
  return { clock, store, state, service, advance, mission: () => store.get("noyau-a").autonomy.mission };
}

test("deadline reached: one cycle, then nothing before the next, no call in between", async () => {
  const { state, advance, mission } = harness();
  await advance();
  assert.equal(state.cycles.length, 1);
  assert.equal(mission().cycleCount, 1);
  await advance(60);
  await advance(60);
  assert.equal(state.cycles.length, 1);
  assert.equal(state.submitted.length, 0);
  assert.ok(Date.parse(mission().nextCycleAt) > START + 23 * HOUR);
});

test("server down for several days: at most one catch-up cycle", async () => {
  const { clock, state, advance } = harness();
  await advance();
  await advance(3);
  await advance(1);
  clock.now += 5 * 24 * HOUR;
  await advance();
  await advance(3);
  await advance(1);
  await advance(1);
  assert.equal(state.cycles.length, 2);
});

test("deadline and counter survive a restart: a new service does not rerun the cycle", async () => {
  const { service, store, clock, state, advance } = harness();
  await advance();
  const restarted = new AutonomousAgents({ store, now: () => clock.now, log: {}, tmux: service.tmux, estimator: service.estimator, agentBusy: async () => true, journal: service.journal, freshStart: service.freshStart });
  await restarted.tick();
  assert.equal(state.cycles.length, 1);
  assert.equal(store.get("noyau-a").autonomy.mission.cycleCount, 1);
});

test("no cycle while the agent works, has a sub-agent or awaits the founder; it starts afterwards", async () => {
  const { state, advance, mission } = harness();
  state.busy = true;
  await advance();
  assert.equal(state.cycles.length, 0);
  assert.equal(mission().held.reason, "busy");
  state.busy = false;
  state.cycleBusy = "founder";
  await advance(1);
  assert.equal(state.cycles.length, 0);
  assert.equal(mission().held.reason, "founder");
  state.cycleBusy = null;
  await advance(1);
  assert.equal(state.cycles.length, 1);
  assert.equal(mission().held, null);
});

test("pause: no cycle, resume: at most one", async () => {
  const { service, state, advance } = harness();
  await service.update("noyau-a", { paused: true });
  await advance();
  await advance(60);
  assert.equal(state.cycles.length, 0);
  await service.update("noyau-a", { paused: false });
  await advance();
  await advance(1);
  assert.equal(state.cycles.length, 1);
});

test("cap already reached: no cycle, capped state, a single notification", async () => {
  const { state, advance, mission, service } = harness({ measure: 5 });
  await advance();
  await advance(1);
  await advance(1);
  assert.equal(state.cycles.length, 0);
  assert.equal(mission().budgetState.status, "capped");
  assert.equal(mission().held.reason, "budget");
  assert.equal(state.notified.length, 1);
  assert.match(state.notified[0].title, /cap reached/);
  await assert.rejects(service.requestCycle("noyau-a"), /Cap reached/);
  assert.equal(service.view("noyau-a").mission.budgets.claude.percent, 5);
});

test("measure impossible: no cycle, no cap lets it through", async () => {
  const { state, advance, mission, service } = harness({ measure: null });
  await advance();
  assert.equal(state.cycles.length, 0);
  assert.equal(mission().budgetState.status, "unmeasurable");
  assert.equal(mission().held.reason, "measure");
  await assert.rejects(service.requestCycle("noyau-a"), /cannot be measured/);
});
