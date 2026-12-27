// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentActivity, groupMissions } from "./mission-boards.js";

const board = (boardId, { done = 0, total = 2, at = 1, projectId = "atlas", question = false, status = "blocked" } = {}) => ({
  boardId, projectId, done, total, updatedAt: new Date(at * 1000).toISOString(),
  features: question ? [{ id: "q", title: "Ask", status, question: { text: "Which?" } }] : [],
});
const ids = (list) => list.map((mission) => mission.boardId);

test("questions come first, then in progress, then finished, the latest move leading each", () => {
  const groups = groupMissions([board("old", { at: 1 }), board("asks", { at: 2, question: true }), board("over", { done: 2, at: 9 }), board("new", { at: 5 })]);
  assert.deepEqual(ids(groups.questions), ["asks"]);
  assert.deepEqual(ids(groups.running), ["new", "old"]);
  assert.deepEqual(ids(groups.finished), ["over"]);
});

test("the project filter keeps one project, and a question on a finished step asks nothing", () => {
  const all = [board("a", { question: true, status: "done" }), board("b", { projectId: "orbit" })];
  assert.deepEqual(ids(groupMissions(all, "atlas").running), ["a"]);
  assert.deepEqual(groupMissions(all, "atlas").questions, []);
  assert.deepEqual(ids(groupMissions(all, "orbit").running), ["b"]);
});

test("an idle agent is said idle, a missing one stopped, an unseen one nothing", () => {
  const running = { isRunning: true };
  assert.equal(agentActivity(running, { agentStatus: { state: "available" } }), "idle");
  assert.equal(agentActivity(running, { agentStatus: { state: "available", subagents: 1 } }), "working");
  assert.equal(agentActivity(running, { agentStatus: { state: "limited" } }), "limited");
  assert.equal(agentActivity({ isRunning: false }, null), "stopped");
  assert.equal(agentActivity(running, null), null);
  assert.equal(agentActivity(running, {}), null);
});
