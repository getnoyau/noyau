// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { compactReview, effectiveReviewMode, feedbackMessage, parseVerdict, pickReviewer, reviewPrompt, reviewSettings, targetsDefaultBranch, TaskReviewService } from "./task-review.js";
import { reviewerCommand } from "./task-reviewer-runner.js";
import { readLinks } from "./todo-document.js";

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

const reply = (verdict, findings = [], summary = "ok") => `Here is my review:\n\`\`\`json\n${JSON.stringify({ verdict, summary, findings })}\n\`\`\``;

test("reviewer is never the author's engine and model", () => {
  const author = { engine: "claude", model: "opus" };
  assert.deepEqual(pickReviewer({ author, available: ["codex", "antigravity"] }), { engine: "codex", model: null });
  assert.deepEqual(pickReviewer({ author, available: ["claude", "antigravity"] }), { engine: "antigravity", model: null }, "the author's engine is skipped even if listed");
  assert.deepEqual(pickReviewer({ author, available: ["codex", "antigravity"], preferred: { engine: "antigravity", model: "gemini-3-pro" } }), { engine: "antigravity", model: "gemini-3-pro" });
  assert.deepEqual(pickReviewer({ author, available: ["codex"], preferred: { engine: "antigravity" } }), { engine: "codex", model: null }, "a preferred engine without quota falls back to the next one");
  assert.deepEqual(pickReviewer({ author, available: [], preferred: { engine: "claude", model: "sonnet" } }), { engine: "claude", model: "sonnet" }, "same engine is allowed with another model");
  assert.equal(pickReviewer({ author, available: [], preferred: { engine: "claude", model: "opus" } }), null, "same engine and model is refused");
  assert.equal(pickReviewer({ author, available: [] }), null);
  assert.deepEqual(pickReviewer({ author: { engine: "codex" }, available: ["claude:acct-1"] }), { engine: "claude:acct-1", model: null }, "a Claude settings account counts as Claude");
});

test("settings default to a review required before the default branch, and clamp rounds", () => {
  assert.deepEqual(reviewSettings(null), { mode: "main", maxRounds: 3, autoMerge: false, engine: null, model: null });
  assert.equal(reviewSettings({ mode: "off" }).mode, "off");
  assert.equal(reviewSettings({ mode: "required", maxRounds: 9 }).maxRounds, 3);
  assert.equal(reviewSettings({ mode: "required", maxRounds: 2 }).maxRounds, 2);
  assert.equal(reviewSettings({ engine: "codex", model: "bad model!" }).model, null);
});

test("verdict parsing tolerates prose, synonyms and bad findings", () => {
  const parsed = parseVerdict(`Thinking {not json}\n{"verdict":"request_changes","summary":"Two bugs","findings":[{"path":"b/src/a.js","line":"12","severity":"high","message":"Null access"},{"file":"../etc/passwd","line":3,"message":"x"},{"message":""}]}`);
  assert.equal(parsed.verdict, "changes");
  assert.deepEqual(parsed.findings[0], { file: "src/a.js", line: 12, endLine: null, severity: "blocker", message: "Null access" });
  assert.equal(parsed.findings[1].file, null, "a path leaving the repository is dropped");
  assert.equal(parsed.findings.length, 2);
  assert.equal(parseVerdict("LGTM!").verdict, null);
  assert.equal(parseVerdict(reply("lgtm")).verdict, "approve");
});

test("mode off never runs a reviewer", async () => {
  const h = harness({ settings: { mode: "off" }, replies: [reply("approve")] });
  assert.equal(await h.ready(), null);
  assert.equal(h.runs.length, 0);
});

test("main mode requires the review for work bound for the default branch and skips the rest", async () => {
  assert.equal(targetsDefaultBranch({ base: "main", branch: "feat/x" }), true);
  assert.equal(targetsDefaultBranch({ base: "origin/master" }), true);
  assert.equal(targetsDefaultBranch({ base: null, branch: "main" }), true, "working on main itself");
  assert.equal(targetsDefaultBranch({ base: "dev", branch: "feat/x" }), false);
  assert.equal(effectiveReviewMode("main", { targetsDefault: true }), "required");
  assert.equal(effectiveReviewMode("main", { targetsDefault: false }), "off");
  assert.equal(effectiveReviewMode("suggest", { targetsDefault: false }), "suggest");

  const toMain = harness({ settings: { mode: "main" }, diff: { base: "main", branch: "feat/a", targetsDefault: true, head: "a1", files: [{ path: "a.js" }], patch: "+a" }, replies: [new Error("quota")] });
  const record = await toMain.ready();
  assert.equal(record.mode, "required");
  assert.match(toMain.reviews.mergeRefusal([toMain.service.todo]), /merging is locked/);
  const elsewhere = harness({ settings: { mode: "main" }, diff: { base: "dev", branch: "feat/b", targetsDefault: false, head: "b1", files: [{ path: "b.js" }], patch: "+b" }, replies: [reply("approve")] });
  assert.equal(await elsewhere.ready(), null);
  assert.equal(elsewhere.runs.length, 0, "no quota spent on a branch that does not go to the default branch");
});

test("the reviewer checks the change against the brief and ignores style", () => {
  const prompt = reviewPrompt({ task: "Add a logout button", branch: "feat/logout", base: "main", files: [{ path: "a.js" }], patch: "+x" });
  assert.match(prompt, /against the task brief/);
  assert.match(prompt, /Ignore style/);
  assert.match(prompt, /Task brief: Add a logout button/);
});

test("approve records the verdict on the task, compact for cards", async () => {
  const h = harness({ replies: [reply("approve", [{ file: "src/login.js", line: 4, severity: "nit", message: "Rename" }], "Looks safe")] });
  const record = await h.ready();
  assert.equal(record.state, "approved");
  assert.equal(h.runs[0].engine, "codex");
  assert.match(h.runs[0].prompt, /```diff\n\+change 0/);
  assert.deepEqual(h.service.todo.aiReview.counts, { blocker: 0, major: 0, minor: 0, nit: 1 });
  assert.equal(h.service.todo.aiReview.summary, "Looks safe");
  assert.equal(h.service.todo.aiReview.mergeBlocked, false);
  assert.match(h.service.comments.at(-1), /approved/);
  assert.deepEqual(readLinks(h.service.todo).aiReview.reviewer, { engine: "codex", model: null }, "the task file keeps the cleaned summary");
});

test("changes go back to the author, rounds are bounded, then the founder decides", async () => {
  const finding = { file: "src/login.js", line: 9, severity: "major", message: "Password logged" };
  const h = harness({ settings: { mode: "required", maxRounds: 2 }, replies: [reply("changes", [finding], "Leaks secrets"), reply("changes", [finding])] });
  const first = await h.ready();
  assert.equal(first.state, "changes");
  assert.equal(first.round, 1);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].sessionId, "s1");
  assert.match(h.sent[0].message, /src\/login\.js:9: Password logged/);
  assert.equal(h.service.todo.aiReview.mergeBlocked, true);
  assert.equal(await h.ready(), first, "the same change is not reviewed twice");
  assert.equal(h.runs.length, 1);
  h.change();
  const second = await h.ready();
  assert.equal(second.round, 2);
  assert.equal(second.state, "exhausted");
  assert.match(h.runs[1].prompt, /previous round[\s\S]*Password logged/);
  assert.equal(h.sent.length, 1, "no message after the last round");
  assert.match(h.service.comments.at(-1), /your decision is needed/);
  h.change();
  assert.equal((await h.ready()).state, "exhausted", "no further round once exhausted");
  assert.equal(h.runs.length, 2);
});

test("a new change after changes requested is approved on the next round", async () => {
  const h = harness({ settings: { mode: "required" }, replies: [reply("changes", [{ message: "Missing test", severity: "major" }]), reply("approve")] });
  await h.ready();
  h.change();
  const record = await h.ready();
  assert.equal(record.state, "approved");
  assert.equal(record.round, 2);
  assert.equal(h.reviews.mergeRefusal([h.service.todo]), null);
});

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

test("no other engine available leaves the task unavailable, unreadable replies fail", async () => {
  const none = harness({ engines: [] });
  assert.equal((await none.ready()).state, "unavailable");
  assert.equal(none.runs.length, 0);
  const garbled = harness({ replies: ["I think it is fine"] });
  assert.equal((await garbled.ready()).state, "failed");
});

test("auto-merge after approval only with an open PR", async () => {
  const h = harness({ settings: { mode: "required", autoMerge: true }, replies: [reply("approve")], todo: { pr: { number: 42, state: "OPEN" } } });
  await h.ready();
  assert.deepEqual(h.merged, [42]);
  assert.match(h.service.comments.at(-1), /PR #42 merged/);
  const noPr = harness({ settings: { mode: "required", autoMerge: true }, replies: [reply("approve")] });
  await noPr.ready();
  assert.deepEqual(noPr.merged, []);
});

test("one review at a time per task", async () => {
  const h = harness({ replies: [reply("approve")] });
  const [a, b] = await Promise.all([h.ready(), h.ready()]);
  assert.equal(a, b);
  assert.equal(h.runs.length, 1);
});

test("feedback message and compact summary", () => {
  const record = { round: 1, maxRounds: 3, reviewer: { engine: "claude:acct", model: "sonnet" }, summary: "Bug", findings: [{ file: "a.js", line: 2, severity: "blocker", message: "Crash" }, { file: null, line: null, severity: "nit", message: "Style" }], state: "changes", mode: "required", at: "2026-12-07T10:00:00.000Z" };
  const message = feedbackMessage(record, "Fix login");
  assert.match(message, /by claude sonnet/);
  assert.match(message, /\[blocker\] a\.js:2: Crash/);
  assert.doesNotMatch(message, /Style/, "nits are not sent back");
  assert.deepEqual(compactReview(record).reviewer, { engine: "claude", model: "sonnet" });
  assert.equal(compactReview(record).mergeBlocked, true);
});

test("reviewer commands give the engine no tools and no project folder", () => {
  const claude = reviewerCommand({ engine: "claude:acct-1", model: "sonnet", scratch: "/tmp/x", outputFile: "/tmp/x/o", claudeConfigFor: (id) => `/cfg/${id}` });
  assert.deepEqual(claude.args.slice(0, 5), ["-p", "--output-format", "text", "--tools", ""]);
  assert.ok(claude.args.includes("--model"));
  assert.equal(claude.env.CLAUDE_CONFIG_DIR, "/cfg/acct-1");
  const codex = reviewerCommand({ engine: "codex", scratch: "/tmp/x", outputFile: "/tmp/x/o" });
  assert.deepEqual(codex.args.slice(0, 5), ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only"]);
  assert.ok(codex.args.includes("/tmp/x/o"));
  assert.throws(() => reviewerCommand({ engine: "shell" }), /Unsupported/);
});

test("the founder can ask again: same change re-reviewed, an exhausted chain restarts at round 1", async () => {
  const h = harness({ settings: { mode: "required", maxRounds: 1 }, replies: [reply("changes", [{ message: "Bug", severity: "major" }]), reply("approve")] });
  assert.equal((await h.ready()).state, "exhausted");
  const again = await h.reviews.onTaskReady({ service: h.service, todo: h.service.todo, session: { id: "s1", assistant: "claude" }, force: true });
  assert.equal(again.state, "approved");
  assert.equal(again.round, 1);
  assert.equal(h.runs.length, 2);
});
