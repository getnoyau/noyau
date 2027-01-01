// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { TaskReviewService } from "./task-review.js";

function memoryStore() {
  const data = {};
  return { load: async () => {}, get: (id) => data[id], set: async (id, value) => { data[id] = value; }, data };
}

function fakeTodos(todo) {
  const comments = [];
  const service = {
    todo: { ...todo },
    update: async (id, changes) => { Object.assign(service.todo, changes); return { todo: service.todo }; },
    addComment: async (id, comment) => { comments.push(comment.text); },
    comments,
  };
  return service;
}

function harness({ settings = { mode: "suggest" }, engines = ["codex", "antigravity"], replies = [], diff = null, todo = {} } = {}) {
  const sent = [], runs = [], merged = [];
  let patch = 0;
  const service = fakeTodos({ id: "t1", text: "Fix login", projectId: "p1", sessionId: "s1", status: "review", ...todo });
  const reviews = new TaskReviewService({
    store: memoryStore(),
    settings: () => settings,
    diff: async () => diff || { base: "main", branch: "feat/login", head: "abc1234", files: [{ path: "src/login.js" }], patch: `+change ${patch}` },
    engines: async () => engines,
    run: async (call) => { runs.push(call); const reply = replies.shift(); if (reply instanceof Error) throw reply; return reply; },
    sendToAuthor: async (message) => { sent.push(message); },
    merge: async ({ todo: item }) => { merged.push(item.pr.number); },
    now: () => Date.parse("2026-12-07T10:00:00Z"),
  });
  const session = { id: "s1", assistant: "claude", model: "opus" };
  const ready = () => reviews.onTaskReady({ service, todo: service.todo, session });
  return { reviews, service, sent, runs, merged, ready, change: () => { patch += 1; } };
}

test("merge gate only applies to required projects without an approval", async () => {
  const h = harness({ settings: { mode: "required" }, replies: [new Error("quota")] });
  const failed = await h.ready();
  assert.equal(failed.state, "failed");
  assert.match(h.reviews.mergeRefusal([h.service.todo]), /merging is locked/);
  const suggest = harness({ settings: { mode: "suggest" } });
  assert.equal(suggest.reviews.mergeRefusal([suggest.service.todo]), null);
  const fresh = harness({ settings: { mode: "required" } });
  assert.match(fresh.reviews.mergeRefusal([fresh.service.todo]), /not approved/, "never reviewed counts as not approved");
});
