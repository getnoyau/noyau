// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { buildMissions, eventKind, mainTask, missionStatus, MISSION_FILTERS } from "./missions-model.js";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const session = (id, state, extra = {}) => ({ id, name: id, assistant: "claude", agentStatus: { state }, activityAt: ago(5), createdAt: ago(600), ...extra });

test("missions come from busy agents, agents with tasks or missions, and recent ones", () => {
  const sessions = [
    session("busy", "working"),
    session("old", "available", { activityAt: ago(3000) }),
    session("tasked", "available", { activityAt: ago(3000) }),
    session("auto", "available", { activityAt: ago(3000), autonomous: { mission: true, paused: false } }),
    session("term", "working", { assistant: "shell" }),
    session("core", "working", { core: true }),
  ];
  const todos = [{ id: "t1", text: "Ship it", status: "review", sessionId: "tasked", createdAt: ago(100), comments: [{ text: "PR #4 linked.", kind: "agent", createdAt: ago(50) }] }];
  const missions = buildMissions({ sessions, todos, inbox: [{ sessionId: "busy", kind: "reply", text: "Done step 1", at: ago(2) }], now: NOW });
  assert.deepEqual(missions.map((mission) => mission.id), ["busy", "tasked", "auto"]);
  const tasked = missions.find((mission) => mission.id === "tasked");
  assert.equal(tasked.origin, "task");
  assert.equal(tasked.status, "review");
  assert.deepEqual(tasked.progress, { step: "review", index: 3, total: 4 });
  assert.deepEqual(tasked.timeline.map((event) => event.kind), ["review", "created"]);
  assert.equal(missions.find((mission) => mission.id === "auto").origin, "autonomous");
  assert.equal(missions[0].output.text, "Done step 1");
});

test("the agent's state wins over the task column, then the task says review or done", () => {
  assert.equal(missionStatus({ agentStatus: { state: "waiting" } }, { status: "done" }), "needs-you");
  assert.equal(missionStatus({ agentStatus: { state: "available", subagents: 2 } }, null), "running");
  assert.equal(missionStatus({ agentStatus: { state: "limited" } }, null), "blocked");
  assert.equal(missionStatus({ agentStatus: { state: "available" } }, { status: "done" }), "done");
  assert.equal(missionStatus({ agentStatus: { state: "available" } }, null), "idle");
});

test("the main task is the one in progress, then the latest", () => {
  assert.equal(mainTask([{ id: "a", status: "todo" }, { id: "b", status: "doing" }, { id: "c", status: "done" }]).id, "b");
  assert.equal(mainTask([]), null);
});

test("lifecycle notes are classified and filters split the list", () => {
  assert.equal(eventKind("PR #12 liée."), "review");
  assert.equal(eventKind("PR #12 merged: task done."), "shipped");
  assert.equal(eventKind("Fin de tour : 3 files changed."), "progress");
  assert.equal(eventKind("Commit abc is on the default branch: task done."), "shipped");
  assert.equal(eventKind("hello"), "note");
  assert.equal(MISSION_FILTERS.attention({ status: "needs-you" }), true);
  assert.equal(MISSION_FILTERS.active({ status: "done" }), false);
});
