// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlanService, normalizeSchedule } from "./orchestrator-service.js";

const local = (day, hours, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();
const iso = (ms) => new Date(ms).toISOString();
const roomy = (at) => ({ claude: { updatedAt: iso(at), fiveHour: { remainingPercent: 90 }, sevenDay: { remainingPercent: 90 } }, codex: { updatedAt: iso(at), windows: [{ remainingPercent: 80 }] } });

async function setup(t, { start = local(8, 10), planner = null } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plans-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const world = { clock: start, todos: new Map(), sessions: new Map(), started: [], notes: [], quotas: roomy(start), failStart: new Set() };
  let counter = 0;
  const tasks = {
    create: async (profileId, { text, projectId }) => { counter += 1; const todo = { id: `t${counter}`, text, projectId, status: "todo" }; world.todos.set(todo.id, todo); return todo; },
    get: async (profileId, id) => world.todos.get(id) || null,
    start: async (profileId, id, sessionId) => Object.assign(world.todos.get(id), { status: "doing", sessionId }),
  };
  const threads = {
    start: async (profileId, options) => {
      if (world.failStart.has(options.assistant)) throw new Error(`${options.assistant} is not installed on this machine.`);
      counter += 1;
      const id = `s${counter}`;
      world.sessions.set(id, "working");
      world.started.push({ id, ...options });
      return { thread: { id, sessionId: id } };
    },
    state: async (id) => ({ state: world.sessions.get(id) || "stopped" }),
  };
  const service = new PlanService({
    file: path.join(dir, "plans.json"), planner,
    engines: async () => [{ id: "claude", available: true, remainingPercent: 80 }, { id: "codex", available: true, remainingPercent: 60 }],
    quotas: async () => world.quotas, tasks, threads,
    notify: async (profileId, note) => { world.notes.push({ profileId, kind: note.kind, summary: note.summary }); },
    now: () => world.clock, log: { warn() {} },
  });
  await service.load();
  return { service, world };
}

const doneTodo = (world, part) => { world.todos.get(part.todoId).status = "done"; };

test("normalizeSchedule validates the window and caps parallelism", () => {
  assert.deepEqual(normalizeSchedule({ mode: "window", start: "23:00", end: "07:00", maxParallel: 9 }), { mode: "window", maxParallel: 4, allowFallback: true, autonomous: false, start: "23:00", end: "07:00" });
  assert.throws(() => normalizeSchedule({ mode: "window", start: "23:00", end: "23:00" }), /time window/);
  assert.equal(normalizeSchedule({}).mode, "now");
});

test("propose uses the local model when it answers, else the heuristic, and suggests engines", async (t) => {
  const { service } = await setup(t, { planner: async () => '{"parts":[{"title":"Schema","scope":"Add the table"},{"title":"API","scope":"Expose it","dependsOn":[1]}]}' });
  const plan = await service.propose("me", { text: "Invoice export", projectId: "p1" });
  assert.equal(plan.source, "model");
  assert.equal(plan.state, "draft");
  assert.deepEqual(plan.parts.map((part) => [part.title, part.engine, part.state]), [["Schema", "claude", "pending"], ["API", "claude", "pending"]]);
  assert.deepEqual(plan.parts[1].dependsOn, [plan.parts[0].id]);
  const { service: plain } = await setup(t, { planner: async () => "sorry" });
  assert.equal((await plain.propose("me", { text: "- a thing\n- then another" })).source, "heuristic");
  await assert.rejects(plain.propose("me", { text: "  " }), /Describe the job/);
});

test("update edits a draft, refuses loops, and keeps started parts", async (t) => {
  const { service } = await setup(t);
  const plan = await service.propose("me", { text: "- one\n- two" });
  const [a, b] = plan.parts;
  await assert.rejects(service.update("me", plan.id, { parts: [{ ...a, dependsOn: [b.id] }, { ...b, dependsOn: [a.id] }] }), /loop/);
  const edited = await service.update("me", plan.id, { parts: [{ ...a, engine: "codex", scope: "One, carefully" }, b, { title: "Three", engine: "claude", dependsOn: [a.id, b.id] }] });
  assert.equal(edited.parts.length, 3);
  assert.equal(edited.parts[0].engine, "codex");
  assert.equal(edited.parts[2].state, "pending");
  await assert.rejects(service.update("other", plan.id, {}), /not found/);
});

test("launch dispatches board tasks and agents in dependency order until the plan lands", async (t) => {
  const { service, world } = await setup(t);
  const draft = await service.propose("me", { text: "- schema\n- then the api\n- docs", projectId: "p1" });
  let plan = await service.launch("me", draft.id, { schedule: { mode: "now", maxParallel: 3 } });
  assert.deepEqual(plan.parts.map((part) => part.state), ["running", "pending", "running"]);
  assert.equal(world.started.length, 2);
  assert.match(world.started[0].prompt, /Part 1 of 3/);
  assert.equal(world.started[0].worktree, true);
  assert.equal(world.todos.get(plan.parts[0].todoId).sessionId, plan.parts[0].sessionId);

  doneTodo(world, plan.parts[0]);
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.deepEqual(plan.parts.map((part) => part.state), ["done", "running", "running"]);
  assert.match(world.started[2].prompt, /Already done before you: "Schema"/i);

  world.todos.get(plan.parts[1].todoId).status = "review";
  doneTodo(world, plan.parts[2]);
  await service.tick();
  assert.deepEqual(service.owned("me", draft.id).parts.map((part) => part.state), ["done", "review", "done"]);
  doneTodo(world, plan.parts[1]);
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.state, "done");
  assert.deepEqual(world.notes.map((note) => note.kind), ["finished"]);
  assert.deepEqual(world.notes[0].summary.done.length, 3);
});

test("a failed part is re-planned once on another engine, then waits for the person", async (t) => {
  const { service, world } = await setup(t);
  const draft = await service.propose("me", { text: "- build it\n- then ship it" });
  let plan = await service.launch("me", draft.id, {});
  const first = plan.parts[0];
  world.sessions.set(first.sessionId, "stopped");
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.parts[0].state, "running");
  assert.equal(plan.parts[0].engine, "codex");
  assert.equal(plan.parts[0].attempts, 2);
  assert.match(world.started.at(-1).prompt, /previous attempt failed: Its agent stopped/);

  world.sessions.set(plan.parts[0].sessionId, "stopped");
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.parts[0].state, "failed");
  assert.equal(plan.state, "attention");
  assert.equal(world.notes.at(-1).kind, "attention");

  plan = await service.retryPart("me", draft.id, plan.parts[0].id, { scope: "Build it with the old API", engine: "claude" });
  assert.equal(plan.parts[0].state, "running");
  assert.equal(plan.parts[0].engine, "claude");
  assert.equal(plan.state, "running");
});

test("an overnight series waits for its window, pauses on dry quotas, resumes on reset and leaves a morning summary", async (t) => {
  const { service, world } = await setup(t, { start: local(8, 18) });
  const draft = await service.propose("me", { text: "- one\n- two\n- three" });
  let plan = await service.launch("me", draft.id, { schedule: { mode: "window", start: "23:00", end: "07:00", maxParallel: 1, allowFallback: false } });
  assert.equal(plan.state, "waiting");
  assert.equal(plan.resumeAt, local(8, 23));
  assert.equal(world.started.length, 0);

  world.clock = local(8, 23, 1);
  world.quotas = { claude: { updatedAt: iso(world.clock), fiveHour: { remainingPercent: 70 }, sevenDay: { remainingPercent: 70 } } };
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.deepEqual(plan.parts.map((part) => part.state), ["running", "pending", "pending"]);

  doneTodo(world, plan.parts[0]);
  world.clock = local(9, 1);
  world.quotas = { claude: { updatedAt: iso(world.clock), fiveHour: { remainingPercent: 2, resetsAt: iso(local(9, 4)) }, sevenDay: { remainingPercent: 50 } } };
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.state, "paused");
  assert.equal(plan.pauseReason, "quota");
  assert.equal(plan.resumeAt, local(9, 4));
  assert.equal(world.started.length, 1);

  world.clock = local(9, 2);
  await service.tick();
  assert.equal(world.started.length, 1);

  world.clock = local(9, 4, 1);
  world.quotas = { claude: { updatedAt: iso(world.clock), fiveHour: { remainingPercent: 100 }, sevenDay: { remainingPercent: 50 } } };
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.state, "running");
  assert.equal(plan.parts[1].state, "running");
  assert.ok(plan.events.some((event) => event.text === "quota-resumed"));

  world.clock = local(9, 7, 2);
  await service.tick();
  plan = service.owned("me", draft.id);
  assert.equal(plan.state, "waiting");
  assert.equal(plan.resumeAt, local(9, 23));
  const morning = world.notes.find((note) => note.kind === "morning");
  assert.deepEqual(morning.summary.done, [plan.parts[0].title]);
  assert.equal(morning.summary.pauses.length, 1);
  assert.equal(plan.summaries.at(-1).kind, "morning");
});

test("a launch error marks the part failed, a manual pause holds dispatch, cancel skips what is left", async (t) => {
  const { service, world } = await setup(t);
  world.failStart.add("codex");
  const draft = await service.propose("me", { text: "- one\n- two" });
  await service.update("me", draft.id, { parts: draft.parts.map((part, index) => ({ ...part, engine: index ? "claude" : "codex" })) });
  let plan = await service.setPaused("me", draft.id, true).catch((error) => error);
  assert.match(plan.message, /not running/);
  plan = await service.launch("me", draft.id, { schedule: { mode: "now", maxParallel: 1, allowFallback: false } });
  assert.equal(plan.parts[0].state, "failed");
  assert.match(plan.parts[0].error, /not installed/);
  plan = await service.setPaused("me", draft.id, true);
  const before = world.started.length;
  await service.tick();
  assert.equal(world.started.length, before);
  const { plan: cancelled } = await service.cancel("me", draft.id);
  assert.equal(cancelled.state, "cancelled");
  assert.ok(cancelled.parts.some((part) => part.state === "skipped"));
  assert.deepEqual(await service.remove("me", draft.id), { removed: true });
});

test("a part in a renamed review column stays in review even after its agent stops", async (t) => {
  const { service, world } = await setup(t);
  const draft = await service.propose("me", { text: "Only one part" });
  let plan = await service.launch("me", draft.id, { schedule: { mode: "now" } });
  const [part] = plan.parts;
  Object.assign(world.todos.get(part.todoId), { status: "to-check", inReview: true });
  world.sessions.set(part.sessionId, "stopped");
  plan = await service.advance(service.store.get(plan.id));
  assert.equal(plan.parts[0].state, "review");
  assert.equal(plan.state, "running");
});
