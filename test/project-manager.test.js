// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { AutonomousAgents } from "../apps/server/autonomous-agents.js";
import { launchPlan } from "../apps/server/agent-restrictions.js";
import { newAutonomy } from "../apps/server/autonomy.js";
import { replaceContext } from "../apps/server/fresh-start.js";
import { ProjectManager } from "../apps/server/project-manager.js";
import { projectRoutes } from "../apps/server/routes/projects.js";
import { classifyUserText } from "../apps/server/transcript-events.js";

const START = Date.parse("2026-12-12T09:00:00Z");
const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const FINDING = "### 1. The refund page promises 14 days\nsite/refund.html:12 against policy.md:4. Verified: both files. Not verified: the live page.\nFix: say 30 days.";

function memoryStore(data) {
  return { get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; } };
}

const agent = (name, extra = {}) => ({ name, assistant: "claude", agentId: `id-${name}`, cwd: "/tmp", projectId: "atlas", profileId: "me", autoRestore: true, ...extra });

function harness({ agents = {}, percentUsed = 1, startFails = false } = {}) {
  const clock = { now: START };
  const state = { answer: "Nothing to report.", after: [], isBusy: false, messages: [], started: [], posted: [], launches: [], during: [], notified: [], boards: 0, percentUsed };
  const store = memoryStore({ a: agent("Ada"), b: agent("Bob", { assistant: "codex" }), ...agents });
  const projects = memoryStore({ atlas: { name: "Atlas", profileId: "me" }, orbit: { name: "Orbit", profileId: "me" } });
  const service = new AutonomousAgents({
    store, now: () => clock.now, log: {},
    tmux: { list: async () => Object.keys(store.all()).map((id) => ({ id })), submit: async (id, text) => { state.posted.push({ id, text }); }, restartAgent: async (launch) => {
      const { model, args } = launchPlan({ ...launch, autonomy: store.get(launch.id).autonomy, effort: store.get(launch.id).engineEffort });
      state.launches.push({ threadId: launch.threadId, model, args });
    } },
    estimator: {
      get lastPassAt() { return clock.now + 1; },
      measure: () => ({ status: "ok", percent: state.percentUsed, resetsAt: "2026-12-18T00:00:00Z" }),
      snapshot: () => ({}), cycleUsage: () => ({ fresh: 10, cached: 0, messages: 1 }), usageToPercent: () => 0.1, missionEstimate: () => ({ status: "pending" }), estimate: () => ({ status: "pending" }), refresh: async () => {},
    },
    agentBusy: async () => state.isBusy,
    storedHistory: async (entry) => entry.conversationHistory || null,
    journal: async () => ({ path: "/data/journal.md", oversized: false }),
    ensureBoard: async () => { state.boards += 1; },
    freshStart: async (id, text) => {
      if (startFails) throw new Error("tmux is gone");
      const { delivered } = await replaceContext({ id, tmux: { ...service.tmux, capture: async () => "" }, store, messages: [{ direction: "in", text: "shown during the review" }], paneState: () => "available", buildPrompt: () => text, wait: async () => {} });
      await delivered;
      state.posted.pop();
      await store.set(id, { ...store.get(id), agentSessionId: "review-thread", transcriptPath: "/t/review-thread.jsonl" });
      state.during.push(store.get(id));
      state.started.push(text);
      state.messages.push({ direction: "in", ...classifyUserText(text) }, { direction: "out", final: true, text: state.answer }, ...state.after);
    },
  });
  const manager = new ProjectManager({ projects, store, autonomousAgents: service, readMessages: async () => state.messages, notify: async (profileId, entry) => { state.notified.push({ profileId, ...entry }); }, scriptsDir: "/noyau/scripts", log: {} });
  service.reviews = manager;
  const advance = async (minutes) => { clock.now += minutes * MINUTE_MS; await service.tick(); await service.lastDelivery; };
  const review = async (answer) => { state.answer = answer; await advance(DAY_MINUTES); for (let i = 0; i < 5; i += 1) await advance(3); };
  return { clock, state, store, projects, service, manager, advance, review };
}

test("the branch permission reaches the review only when the founder turned it on", async () => {
  const { manager, state, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await manager.set("atlas", { prepareFixes: true, cadenceHours: 24 });
  await review("Nothing to report.");
  assert.match(state.started[0], /new local branch/);
  assert.match(state.started[0], /Never merge, push or deploy it/);
});

const WITH_CONVERSATION = { model: "opus", engineEffort: { engine: "claude", level: "high" }, agentSessionId: "usual-thread", transcriptPath: "/t/usual-thread.jsonl", conversationHistory: [{ direction: "in", text: "older" }], contextEvents: [{ kind: "compact" }] };

test("the findings are posted in the usual conversation before the founder is told", async () => {
  const { manager, state, store, advance, service } = harness({ agents: { a: agent("Ada", WITH_CONVERSATION) } });
  service.reviews.notify = async () => { state.notified.push({ threadId: store.get("a").agentSessionId, posted: state.posted.length }); };
  await manager.set("atlas", { sessionId: "a" });
  state.answer = FINDING;
  await advance(DAY_MINUTES);
  for (let i = 0; i < 2; i += 1) await advance(3);
  assert.equal(state.posted.length, 0);
  assert.equal(manager.view("atlas").isRunning, true);
  await advance(3);
  assert.deepEqual(state.notified, [{ threadId: "usual-thread", posted: 1 }]);
  assert.ok(state.posted[0].text.endsWith(FINDING));
  assert.match(state.posted[0].text, /"do it"/);
  assert.equal(classifyUserText(state.posted[0].text).from, "Mission");
  await advance(3);
  assert.equal(store.get("a").autonomy.handoff, null);
  assert.equal(state.posted.length, 1);
});

test("a review interrupted by the founder, a failed start or a pause still gives the conversation back", async () => {
  const scenarios = [
    { act: ({ manager }) => manager.set("atlas", { sessionId: null }) },
    { act: ({ service }) => service.update("a", { enabled: false }) },
    { act: ({ service }) => service.update("a", { paused: true }) },
    { act: async () => {}, startFails: true },
  ];
  for (const { act, startFails } of scenarios) {
    const context = harness({ startFails, agents: { a: agent("Ada", WITH_CONVERSATION) } });
    await context.manager.set("atlas", { sessionId: "a" });
    await context.advance(DAY_MINUTES);
    await act(context);
    for (let i = 0; i < 3; i += 1) await context.advance(3);
    const { agentSessionId, autonomy } = context.store.get("a");
    assert.equal(agentSessionId, "usual-thread", String(act));
    assert.ok(!autonomy.parked);
    assert.equal(context.state.launches.at(-1).model, "opus");
  }
});

// The server stopped between the review's empty context and its instructions, then starts again.
async function interruptedReview(messages = []) {
  const h = harness();
  await h.manager.set("atlas", { sessionId: "a" });
  await h.store.set("a", { ...h.store.get("a"), agentSessionId: "usual-thread", conversationHistory: [{ direction: "in", text: "usual" }] });
  const cut = new Promise(() => {});
  let hasCut;
  const reached = new Promise((resolve) => { hasCut = resolve; });
  const { freshStart } = h.service;
  h.service.freshStart = async (id) => {
    await replaceContext({ id, tmux: { ...h.service.tmux, capture: async () => "" }, store: h.store, messages: [], paneState: () => "available", buildPrompt: () => "", wait: () => cut });
    hasCut();
    return cut;
  };
  h.clock.now += DAY_MINUTES * MINUTE_MS;
  void h.service.tick();
  await reached;
  const startedAt = h.store.get("a").contextTransition.startedAt;
  h.state.messages.push(...messages.map((message) => ({ at: Date.parse(startedAt) + MINUTE_MS, ...message })));
  await h.store.set("a", { ...h.store.get("a"), agentSessionId: "context-after-the-cut" });
  const restarted = new AutonomousAgents({ ...h.service, freshStart });
  restarted.interrupted = restarted.interruptedStarts();
  return { ...h, restarted, tick: async (minutes) => { h.clock.now += minutes * MINUTE_MS; await restarted.tick(); await restarted.lastDelivery; } };
}

test("a review cut by a server stop gives the conversation back and is tried again", async () => {
  const { manager, store, state, tick } = await interruptedReview();
  assert.equal(manager.view("atlas").isRunning, true);
  await tick(1);
  assert.equal(manager.view("atlas").isRunning, false);
  assert.equal(store.get("a").contextTransition, null);
  assert.equal(store.get("a").agentSessionId, "usual-thread");
  assert.equal(store.get("a").autonomy.parked, null);
  await tick(DAY_MINUTES);
  assert.equal(state.started.length, 1);
  assert.match(state.started[0], /Review 1 of/);
});

test("a review cut by a server stop never replaces the conversation the founder went on with", async () => {
  const { manager, store, state, tick } = await interruptedReview([{ direction: "in", kind: "founder", text: "Look at the tickets" }]);
  await tick(1);
  assert.equal(manager.view("atlas").isRunning, false);
  assert.equal(store.get("a").agentSessionId, "context-after-the-cut");
  assert.equal(store.get("a").autonomy.parked, null);
  await tick(1);
  assert.equal(store.get("a").restrictionRestartPending, false);
  assert.equal(state.launches.at(-1).threadId, "context-after-the-cut");
  assert.equal(state.launches.at(-1).model, null);
});

test("refused: an agent on a mission, an engine without cycles, an agent of another project; the manager stays", async () => {
  const mission = newAutonomy({ mission: { text: "Backlinks", cadenceHours: 24 } }, START);
  const { manager } = harness({ agents: { c: agent("Cleo", { autonomy: mission }), d: agent("Dan", { assistant: "gemini" }), e: agent("Eve", { projectId: "orbit" }) } });
  await manager.set("atlas", { sessionId: "a" });
  await assert.rejects(manager.set("atlas", { sessionId: "c" }), /already runs a mission/);
  await assert.rejects(manager.set("atlas", { sessionId: "d" }), /Only Claude and Codex/);
  await assert.rejects(manager.set("atlas", { sessionId: "e" }), /one of the project's agents/);
  assert.equal(manager.view("atlas").sessionId, "a");
});

test("only the project's owner sets its manager, among their own agents", async (t) => {
  const { manager } = harness();
  const app = express().use(express.json()).use((request, _response, next) => { request.profile = { id: request.get("x-profile") }; next(); });
  app.use(projectRoutes({ projectManager: manager, sessionOwned: (_profileId, id) => id !== "b", assertProjectOwned: (profileId) => { if (profileId !== "me") throw Object.assign(new Error("Forbidden"), { statusCode: 403 }); } }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 400).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const put = (profile, body) => fetch(`http://127.0.0.1:${server.address().port}/api/projects/atlas/manager`, { method: "PUT", headers: { "content-type": "application/json", "x-profile": profile }, body: JSON.stringify(body) });
  assert.equal((await put("other", { sessionId: "a" })).status, 403);
  assert.equal((await put("me", { sessionId: "b" })).status, 404);
  assert.equal((await (await put("me", { sessionId: "a" })).json()).manager.sessionId, "a");
  assert.equal((await (await put("me", { sessionId: null })).json()).manager, null);
});
