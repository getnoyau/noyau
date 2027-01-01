// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlanService } from "./orchestrator-service.js";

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
