// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { AutonomousAgents } from "../apps/server/autonomous-agents.js";
import { launchPlan } from "../apps/server/agent-restrictions.js";
import { cyclesOwnContext, newAutonomy } from "../apps/server/autonomy.js";
import { replaceContext } from "../apps/server/fresh-start.js";
import { ProjectManager, parseFindings, reviewTranscript } from "../apps/server/project-manager.js";
import { projectRoutes } from "../apps/server/routes/projects.js";
import { classifyUserText } from "../apps/server/transcript-events.js";
import { inboxSections } from "../apps/web/src/inbox-model.js";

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

test("no manager by default; the designated agent reviews daily, at the normal level", async () => {
  const { manager, store } = harness();
  assert.equal(manager.view("atlas"), null);
  const view = await manager.set("atlas", { sessionId: "a" });
  assert.deepEqual(view, { sessionId: "a", prepareFixes: false, cadenceHours: 24, level: "normal", nextReviewAt: new Date(START + DAY_MINUTES * MINUTE_MS).toISOString(), heldReason: null, isPaused: false, isRunning: false });
  assert.equal(store.get("a").autonomy.mission.watchIncidents, false);
  assert.equal(manager.view("orbit"), null);
});

test("a review starts once per cadence, never at designation, and says what it may not do", async () => {
  const { manager, state, advance, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await advance(60);
  assert.equal(state.started.length, 0);
  await review("Nothing to report.");
  assert.equal(state.started.length, 1);
  assert.equal(state.boards, 0);
  assert.match(state.started[0], /Review 1 of the project "Atlas"/);
  assert.match(state.started[0], /Never act outside the repository/);
  assert.match(state.started[0], /do not change, commit or create any project file/);
  assert.equal(classifyUserText(state.started[0]).kind, "incident");
  await advance(60);
  assert.equal(state.started.length, 1);
});

test("the branch permission reaches the review only when the founder turned it on", async () => {
  const { manager, state, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await manager.set("atlas", { prepareFixes: true, cadenceHours: 24 });
  await review("Nothing to report.");
  assert.match(state.started[0], /new local branch/);
  assert.match(state.started[0], /Never merge, push or deploy it/);
});

test("the weekly cap holds a review", async () => {
  const { manager, state, advance } = harness({ percentUsed: 5 });
  await manager.set("atlas", { sessionId: "a" });
  await advance(DAY_MINUTES);
  assert.equal(state.started.length, 0);
});

test("each agent is measured by the estimator of its own account: a dead primary login holds nobody else", async () => {
  const { manager, service, store, state, advance } = harness();
  const readable = service.estimator;
  const unread = { ...readable, measure: () => ({ status: "unmeasurable", reason: "no-quota" }) };
  let workAccountReady = false;
  service.estimatorFor = (entry) => (entry.claudeAccountId === "work" && workAccountReady ? readable : unread);
  await store.set("a", { ...store.get("a"), claudeAccountId: "work" });
  await manager.set("atlas", { sessionId: "a" });
  await advance(DAY_MINUTES + 60);
  assert.equal(state.started.length, 0);
  assert.equal(manager.view("atlas").heldReason, "measure");
  assert.ok(Date.parse(manager.view("atlas").nextReviewAt) < START + (DAY_MINUTES + 60) * MINUTE_MS, "the review stays due");
  workAccountReady = true;
  await advance(1);
  assert.equal(state.started.length, 1);
  assert.equal(manager.view("atlas").heldReason, null);
  assert.ok(Date.parse(manager.view("atlas").nextReviewAt) > START + DAY_MINUTES * MINUTE_MS);
});

test("a finished review keeps its findings' titles for the panel", async () => {
  const { manager, service, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await review(FINDING);
  assert.deepEqual(service.view("a").mission.cycles[0].findings, ["The refund page promises 14 days"]);
  await review("Nothing to report.");
  assert.deepEqual(service.view("a").mission.cycles[0].findings, []);
});

test("nothing found, no heading or an engine error: the founder hears nothing", async () => {
  for (const answer of ["Nothing to report.", "Rien à signaler.", "API Error: 529 overloaded", "```\n### 1. An example\n```"]) {
    const { manager, state, review } = harness();
    await manager.set("atlas", { sessionId: "a" });
    await review(answer);
    assert.equal(state.started.length, 1);
    assert.deepEqual(state.notified, [], answer);
  }
});

test("findings arrive as one quiet inbox entry per review that opens the manager", async () => {
  const { manager, state, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await review(`${FINDING}\n\n### 2. **Checkout ignores the fee**\nDetails.`);
  assert.equal(state.notified.length, 1);
  const { tag, ...entry } = state.notified[0];
  assert.deepEqual(entry, { profileId: "me", kind: "agent", level: "info", title: "Atlas: 2 findings", body: "The refund page promises 14 days · Checkout ignores the fee", url: "/?session=a&profile=me", target: { kind: "session", id: "a", state: "review" } });
  await review(FINDING);
  assert.equal(state.notified.length, 2);
  assert.equal(state.notified[1].title, "Atlas: 1 finding");
  assert.notEqual(state.notified[1].tag, tag);
});

test("an urgent finding alerts and lands among what needs the founder", async () => {
  const { manager, state, review } = harness();
  await manager.set("atlas", { sessionId: "a" });
  await review("### 1. [urgent] Payments fail since this morning\nDetails.");
  const [entry] = state.notified;
  assert.equal(entry.level, "alert");
  assert.equal(entry.body, "Payments fail since this morning");
  assert.equal(inboxSections({ feed: [{ id: "1", readAt: null, ...entry }] }).needs.length, 1);
});

test("a founder message written during the review does not hide its findings", () => {
  const messages = [
    { direction: "in", kind: "incident", from: "Mission", text: "Review 1" },
    { direction: "out", final: false, text: "Reading" },
    { direction: "out", final: true, text: FINDING },
    { direction: "in", text: "do it" },
    { direction: "out", final: true, text: "Done." },
  ];
  assert.deepEqual(reviewTranscript(messages), { answer: FINDING, exchange: messages.slice(3) });
  assert.deepEqual(reviewTranscript([{ direction: "out", text: FINDING }]), { answer: null, exchange: [] });
  assert.deepEqual(parseFindings(FINDING), [{ title: "The refund page promises 14 days", isUrgent: false }]);
});

const WITH_CONVERSATION = { model: "opus", engineEffort: { engine: "claude", level: "high" }, agentSessionId: "usual-thread", transcriptPath: "/t/usual-thread.jsonl", conversationHistory: [{ direction: "in", text: "older" }], contextEvents: [{ kind: "compact" }] };

test("a review runs at its own level beside the conversation, which comes back with the usual model and effort", async () => {
  const { manager, state, store, review } = harness({ agents: { a: agent("Ada", WITH_CONVERSATION) } });
  await manager.set("atlas", { sessionId: "a" });
  assert.equal(state.launches.length, 0, "designating the agent does not touch it");
  await review(FINDING);
  assert.deepEqual(state.launches, [{ threadId: null, model: "sonnet", args: [] }, { threadId: "usual-thread", model: "opus", args: ["--effort", "high"] }]);
  assert.equal(state.during[0].agentSessionId, "review-thread");
  const { agentSessionId, transcriptPath, conversationHistory, contextEvents, model, engineEffort, autonomy, restrictionRestartPending } = store.get("a");
  assert.deepEqual({ agentSessionId, transcriptPath, conversationHistory, contextEvents, model, engineEffort }, WITH_CONVERSATION);
  assert.equal(autonomy.parked, null);
  assert.equal(restrictionRestartPending, false);
});

test("the review level is a choice, economy included, and never reaches the founder's replies", async () => {
  const { manager, state, store, review, service } = harness({ agents: { a: agent("Ada", WITH_CONVERSATION) } });
  await manager.set("atlas", { sessionId: "a" });
  assert.equal((await manager.set("atlas", { level: "eco" })).level, "eco");
  await assert.rejects(manager.set("atlas", { level: "turbo" }), /Invalid level/);
  await review(FINDING);
  assert.deepEqual(state.launches.map((launch) => launch.model), ["haiku", "opus"]);
  await service.update("a", { level: "max" });
  assert.equal(manager.view("atlas").level, "max", "the agent's own settings change the same level");
  assert.equal(launchPlan({ assistant: "claude", model: "opus", autonomy: store.get("a").autonomy }).model, "opus");
  assert.equal(state.launches.length, 2);
});

test("a Codex manager reviews at the review effort and gets its thread and effort back", async () => {
  const { manager, state, review } = harness({ agents: { b: agent("Bob", { assistant: "codex", model: "gpt", threadId: "codex-thread", engineEffort: { engine: "codex", level: "xhigh" } }) } });
  await manager.set("atlas", { sessionId: "b" });
  await review(FINDING);
  assert.deepEqual(state.launches, [{ threadId: null, model: "gpt", args: ["-c", "model_reasoning_effort=medium"] }, { threadId: "codex-thread", model: "gpt", args: ["-c", "model_reasoning_effort=xhigh"] }]);
});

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

test("a silent review gives the conversation back without writing in it", async () => {
  const { manager, state, store, review } = harness({ agents: { a: agent("Ada", WITH_CONVERSATION) } });
  await manager.set("atlas", { sessionId: "a" });
  await review("Nothing to report.");
  assert.equal(store.get("a").agentSessionId, "usual-thread");
  assert.deepEqual(state.posted, []);
});

test("what the founder wrote during a review is carried to the usual conversation", async () => {
  const { manager, state, review } = harness();
  state.after = [{ direction: "in", kind: "founder", text: "Also check the footer" }, { direction: "out", final: true, text: "The footer is fine." }];
  await manager.set("atlas", { sessionId: "a" });
  await review("Nothing to report.");
  assert.match(state.posted[0].text, /- Founder: Also check the footer\n- You: The footer is fine\./);
  assert.deepEqual(state.notified, []);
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

test("a review whose instructions had arrived before the server stopped goes on to its end", async () => {
  const { manager, store, tick } = await interruptedReview([{ direction: "in", kind: "incident", from: "Mission", text: "Review 1" }]);
  await tick(1);
  assert.equal(store.get("a").contextTransition, null);
  assert.equal(manager.view("atlas").isRunning, true);
  for (let i = 0; i < 4; i += 1) await tick(3);
  assert.equal(manager.view("atlas").isRunning, false);
  assert.equal(store.get("a").agentSessionId, "usual-thread");
});

test("a conversation that failed to come back is retried on the right thread", async () => {
  const { manager, state, store, service, advance } = harness({ agents: { a: agent("Ada", WITH_CONVERSATION) } });
  await manager.set("atlas", { sessionId: "a" });
  await advance(DAY_MINUTES);
  const { restartAgent } = service.tmux;
  service.tmux.restartAgent = async () => { throw new Error("tmux is gone"); };
  for (let i = 0; i < 2; i += 1) await advance(3);
  assert.equal(store.get("a").restrictionRestartPending, true);
  service.tmux.restartAgent = restartAgent;
  await advance(3);
  assert.deepEqual(state.launches.at(-1), { threadId: "usual-thread", model: "opus", args: ["--effort", "high"] });
  assert.equal(store.get("a").restrictionRestartPending, false);
});

test("between reviews the manager's own conversation is trimmed like any other agent's", async () => {
  const { manager, store, advance } = harness();
  await manager.set("atlas", { sessionId: "a" });
  assert.equal(cyclesOwnContext(store.get("a").autonomy), false);
  await advance(DAY_MINUTES);
  assert.equal(cyclesOwnContext(store.get("a").autonomy), true);
});

test("removing the manager gives the agent back what it had before", async () => {
  const previous = newAutonomy({ level: "max", mission: null }, START);
  const { manager, store } = harness({ agents: { a: agent("Ada", { autonomy: previous }) } });
  await manager.set("atlas", { sessionId: "a" });
  assert.equal(store.get("a").autonomy.level, "max");
  assert.equal(await manager.set("atlas", { sessionId: null }), null);
  assert.equal(store.get("a").autonomy.enabled, true);
  assert.equal(store.get("a").autonomy.level, "max");
  assert.equal(store.get("a").autonomy.mission, undefined);
});

test("choosing another manager keeps the cadence and stops the first one's reviews", async () => {
  const { manager, store } = harness();
  await manager.set("atlas", { sessionId: "a", cadenceHours: 168 });
  const view = await manager.set("atlas", { sessionId: "b" });
  assert.equal(view.sessionId, "b");
  assert.equal(view.cadenceHours, 168);
  assert.equal(store.get("a").autonomy.enabled, false);
});

test("a manager moved to another project, or whose project is gone, stops by itself", async () => {
  for (const leave of [({ store }) => store.set("a", { ...store.get("a"), projectId: "orbit" }), ({ projects }) => { delete projects.all().atlas; }]) {
    const context = harness();
    await context.manager.set("atlas", { sessionId: "a" });
    await leave(context);
    assert.equal(context.manager.view("atlas"), null);
    await context.advance(DAY_MINUTES);
    assert.equal(context.state.started.length, 0);
    assert.equal(context.store.get("a").autonomy.enabled, false);
  }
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
