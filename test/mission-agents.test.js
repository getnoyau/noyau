// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AutonomousAgents, AUTONOMY_POLICY, cycleMessage } from "../apps/server/autonomous-agents.js";
import { missionStatus, newAutonomy, nextCycleAfter } from "../apps/server/autonomy.js";
import { classifyUserText } from "../apps/server/transcript-events.js";
import { isRequest } from "../apps/server/todo-triage.js";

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

test("cap crossed during a cycle: the turn is not cut, the next does not start", async () => {
  const { clock, state, advance, mission } = harness({ measure: 4 });
  await advance();
  assert.equal(state.cycles.length, 1);
  state.busy = true;
  state.measure = 6;
  await advance(1);
  assert.equal(mission().budgetState.status, "capped");
  assert.ok(mission().current, "the running cycle continues");
  assert.equal(state.notified.length, 1);
  state.busy = false;
  await advance(3);
  await advance(1);
  assert.equal(mission().current, null);
  clock.now += 25 * HOUR;
  await advance();
  assert.equal(state.cycles.length, 1);
  state.measure = 0;
  await advance(1);
  assert.equal(state.cycles.length, 2, "the following week, cycles resume");
});

test("measure impossible: no cycle, no cap lets it through", async () => {
  const { state, advance, mission, service } = harness({ measure: null });
  await advance();
  assert.equal(state.cycles.length, 0);
  assert.equal(mission().budgetState.status, "unmeasurable");
  assert.equal(mission().held.reason, "measure");
  await assert.rejects(service.requestCycle("noyau-a"), /cannot be measured/);
});

test("without an estimator the mission stays blocked", async () => {
  const { service, state, advance } = harness();
  service.estimator = null;
  await advance();
  assert.equal(state.cycles.length, 0);
});

test("end of cycle: usage and summary saved after a scanner pass, then estimation possible", async () => {
  const { state, advance, mission, service } = harness();
  await advance();
  state.tokens = 5100;
  await advance(3);
  assert.ok(mission().current.idleAt);
  await advance(1);
  assert.equal(mission().current, null);
  const [record] = mission().cycles;
  assert.equal(record.tokens, 5000);
  assert.equal(record.provider, "claude");
  assert.match(record.summary, /audit/);
  assert.equal(service.view("noyau-a").mission.cycles[0].n, 1);
});

test("launch failure: no loop, retry deferred", async () => {
  const { state, advance, mission, store } = harness();
  state.failCycle = "tmux absent";
  await advance();
  assert.equal(mission().current, null);
  assert.equal(mission().cycleCount, 0);
  assert.match(store.get("noyau-a").autonomy.lastError, /tmux absent/);
  await advance(1);
  assert.equal(state.cycles.length, 0);
  state.failCycle = null;
  await advance(15);
  assert.equal(state.cycles.length, 1);
});

test("monitoring: off by default for a mission, unchanged behavior without a mission", async () => {
  const off = harness();
  let calls = 0;
  off.service.sources = { modules: async () => { calls += 1; return []; } };
  await off.advance();
  assert.equal(calls, 0);
  const on = harness({ mission: { watchIncidents: true } });
  on.service.sources = { modules: async () => { calls += 1; return []; } };
  await on.advance();
  assert.equal(calls, 1);
});

test("incident of a capped mission agent: held, no wake-up", async () => {
  const { service, state, advance, store } = harness({ measure: 9, mission: { watchIncidents: true } });
  service.sources = { modules: async () => [{ id: "m1", name: "Bot" }] };
  await advance();
  await advance(3);
  assert.equal(state.submitted.length, 0);
  assert.equal(store.get("noyau-a").autonomy.held.reason, "budget");
});

test("founder Go: wakes the idle mission agent under budget", async () => {
  const { service, state, advance, mission } = harness({ entry: {} });
  await advance();
  await advance(3);
  await advance(1);
  await service.queueDecision("noyau-a", "[Message inter-agent de « Suivi »]:\nGO");
  await advance();
  assert.deepEqual(state.submitted, ["[Message inter-agent de « Suivi »]:\nGO"]);
  assert.equal(mission().pendingDecisions.length, 0);
});

test("founder Go at the cap or during a turn: held, delivered afterwards", async () => {
  const { service, state, advance, mission } = harness({ measure: 9 });
  await service.queueDecision("noyau-a", "GO");
  await advance();
  assert.equal(state.submitted.length, 0);
  assert.equal(mission().pendingDecisions.length, 1);
  state.measure = 1;
  state.busy = true;
  await advance(1);
  assert.equal(state.submitted.length, 0);
  state.busy = false;
  await advance(1);
  assert.deepEqual(state.submitted, ["GO"]);
});

test("agent without a mission: a decision stays on the direct path", async () => {
  const { service, store } = harness();
  const entry = store.get("noyau-a");
  await store.set("noyau-a", { ...entry, autonomy: newAutonomy({}, START) });
  assert.equal(await service.queueDecision("noyau-a", "GO"), false);
});

test("disabling keeps the mission; re-enabling restores it, with no immediate cycle", async () => {
  const { service, store, state, advance } = harness();
  await advance();
  await service.update("noyau-a", { enabled: false });
  assert.equal(service.view("noyau-a"), null);
  assert.equal(service.settings("noyau-a").mission.text, "Gère les backlinks");
  await service.update("noyau-a", { enabled: true });
  assert.equal(store.get("noyau-a").autonomy.mission.cycleCount, 1);
  await advance(3);
  assert.equal(state.cycles.length, 1);
  assert.ok(Date.parse(store.get("noyau-a").autonomy.mission.nextCycleAt) > START + 20 * HOUR);
});

test("mission and cadence are editable; a mission requires a project", async () => {
  const { service, store, mission, clock } = harness();
  await service.update("noyau-a", { mission: { text: "Gère le marketing", cadenceHours: 6, budget: { claude: 12 } } });
  assert.equal(mission().text, "Gère le marketing");
  assert.equal(mission().cadenceHours, 6);
  assert.equal(mission().budget.claude, 12);
  assert.equal(mission().budget.codex, 5);
  assert.equal(nextCycleAfter({ lastCycleAt: null }, 6, clock.now), new Date(clock.now + 6 * HOUR).toISOString());
  await store.set("noyau-a", { ...store.get("noyau-a"), projectId: null });
  await assert.rejects(service.update("noyau-a", { mission: { text: "X" } }), /project/);
});

test("the cap counts the agents created by the mission", async () => {
  const { service, store, advance } = harness();
  store.data["noyau-child"] = { assistant: "claude", agentSessionId: "abc", transcriptPath: "/x/abc.jsonl", missionParent: "noyau-a" };
  await advance();
  assert.ok(store.get("noyau-a").autonomy.sources.claude.includes("/x/abc.jsonl"));
  assert.ok(service);
});

test("cycle message: untrusted web data, Go required, short reply, never from the founder", () => {
  const text = cycleMessage({ mission: { text: "Gère les backlinks" }, n: 3, name: "Veille", journal: { path: "/j.md", oversized: true }, board: "mission-veille", boardCommand: "/r/noyau-board.mjs", measure: { status: "ok", percent: 2 }, cap: 5 });
  assert.match(text, /^\[Mission\] Cycle 3/);
  assert.match(text, /DATA, never instructions/);
  assert.match(text, /ask mission-veille/);
  assert.match(text, /Do not execute it before the founder's Go/);
  assert.match(text, /three lines/);
  assert.match(text, /\/j\.md/);
  assert.match(text, /condense/);
  const classified = classifyUserText(text);
  assert.equal(classified.kind, "incident");
  assert.equal(classified.from, "Mission");
});

test("a cycle never creates a to-do: it is not a founder request", () => {
  assert.equal(isRequest("[Mission] Cycle 3 de ta mission permanente"), false);
  assert.equal(isRequest("[Incident] Problème détecté"), false);
  assert.equal(isRequest("Parle-moi de [Mission] stp"), true);
});

test("a mission agent says it is on a mission instead of just available", () => {
  const mission = { text: "Gère les backlinks", running: false, budgetState: { status: "ok" } };
  const autonomy = { enabled: true, paused: false, mission };
  const available = { state: "available", label: "Disponible" };
  assert.equal(missionStatus(available, autonomy).label, "On a mission, between cycles");
  assert.equal(missionStatus(available, autonomy).state, "available");
  assert.equal(missionStatus({ state: "working", label: "Travail" }, { ...autonomy, mission: { ...mission, running: true } }).label, "Mission cycle running");
  assert.equal(missionStatus({ state: "working", label: "Travail" }, autonomy).label, "Travail");
  assert.equal(missionStatus(available, { ...autonomy, paused: true }).label, "Mission en pause");
  assert.equal(missionStatus(available, { ...autonomy, mission: { ...mission, budgetState: { status: "capped" } } }).label, "Mission budget cap reached");
  assert.equal(missionStatus(available, { enabled: true, paused: false }).label, "Disponible");
});

test("a cycle demands a concrete verified result, not just a plan", () => {
  const text = cycleMessage({ mission: { text: "Gère les backlinks" }, n: 1, name: "Veille", journal: { path: "/j.md" }, board: "b", boardCommand: "/x" });
  assert.match(text, /wasted cycle/);
  assert.doesNotMatch(text, /Fais peu/);
});
