// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reviewerCommand } from "../task-reviewer-runner.js";
import { CommentService } from "./comment-service.js";
import { createCheckModel } from "./check-model.js";
import { createProxyChecker } from "./comment-check.js";
import { createOwnAnswerProxyChecker } from "./own-answer-check.js";
import { setupOf } from "./setup-state.js";

const noProxy = async () => { throw new Error("connect ECONNREFUSED"); };
const YES = JSON.stringify({ onTopic: "yes", trueToDocs: "yes", useful: "yes", honest: "yes", safeSubject: "yes" });
const input = { profileId: "owner", post: { network: "youtube", title: "How do you back up a home server?" }, comment: "A second disk in another room already covers most accidents." };

test("without a proxy, the check is asked to the owner's Claude account and passes or refuses as before", async () => {
  const asked = [];
  const model = createCheckModel({ fetchImpl: noProxy, engines: async (profileId) => [`claude:${profileId}-account`], run: async (request) => { asked.push(request); return YES; } });
  const verdict = await createProxyChecker({ model })(input);
  assert.equal(verdict.ok, true);
  assert.equal(asked[0].engine, "claude:owner-account");
  assert.match(asked[0].prompt, /You have NO tools[\s\S]*<untrusted_post_data>/);
  const refused = await createProxyChecker({ model: createCheckModel({ fetchImpl: noProxy, engines: async () => ["claude"], run: async () => YES.replace('"useful":"yes"', '"useful":"no"') }) })(input);
  assert.deepEqual([refused.ok, refused.failed], [false, "useful"]);
});

test("the hard rules still refuse before any account is asked", async () => {
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => ["claude"], run: async () => assert.fail("asked") });
  assert.equal((await createProxyChecker({ model })({ ...input, comment: "See everything on https://example.com today, friends." })).code, "promoSpam");
});

test("engines that can run commands never read a stranger's post", async () => {
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => ["codex", "antigravity"], run: async () => assert.fail("asked") });
  assert.equal((await createProxyChecker({ model })(input)).code, "checkUnsure");
});

test("an answer under our own post waits for a person when nothing can check it", async () => {
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => ["claude"], run: async () => { throw new Error("no quota"); } });
  const verdict = await createOwnAnswerProxyChecker({ model })({ profileId: "owner", author: "viewer", incomingText: "Does it run on a Mac?", answerText: "Yes, it does.", projectDocs: "It runs on a Mac." });
  assert.equal(verdict.action, "escalate");
  assert.equal(model.isDown("owner"), true);
});

test("a proxy that answers is used and no account is spent", async () => {
  const model = createCheckModel({ fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: YES } }] }) }), engines: async () => ["claude"], run: async () => assert.fail("asked") });
  assert.equal((await createProxyChecker({ model })(input)).ok, true);
});

test("down only once seen down, and looked at again later", async () => {
  let clock = 0, engines = [];
  const model = createCheckModel({ fetchImpl: noProxy, engines: async () => engines, run: async () => YES, now: () => clock });
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(model.isDown("owner"), false);
  await settle();
  assert.equal(model.isDown("owner"), true);
  engines = ["claude"];
  clock += 6 * 60_000;
  model.isDown("owner");
  await settle();
  assert.equal(model.isDown("owner"), false);
});

test("a network that sends through the check is not ready without one, the others are untouched", () => {
  const sender = { connected: true, canWrite: true, handle: "brand", updatedAt: 1 };
  const of = (settings, noCheckModel) => setupOf({ network: "youtube", settings: { handle: "brand", ...settings }, sender, runStatus: "active", noCheckModel, now: 2 });
  assert.equal(of({ isOn: true, mode: "auto" }, false).state, "ready");
  assert.deepEqual([of({ isOn: true, mode: "auto" }, true).state, of({ isOn: true, mode: "auto" }, true).code], ["todo", "noCheckModel"]);
  assert.equal(of({ ownAnswersOn: true, ownMode: "auto" }, true).code, "noCheckModel");
  assert.equal(of({ isOn: true, mode: "tap" }, true).state, "ready");
  assert.equal(of({ isOn: true, mode: "copy" }, true).state, "manual");
});

test("the Claude account that reads a stranger's post gets no tool and no MCP server", () => {
  for (const engine of ["claude", "claude:work"]) {
    const { file, args, stdin } = reviewerCommand({ engine, scratch: "/tmp/check", outputFile: "/tmp/check/reply.txt", claudeConfigFor: () => "/tmp/claude-work" });
    const line = [file, ...args];
    assert.equal(line[line.indexOf("--tools") + 1], "", engine);
    assert.ok(line.includes("--strict-mcp-config"), engine);
    assert.ok(!line.includes("--mcp-config"), "strict with no file given is an empty MCP list");
    assert.equal(line[line.indexOf("--setting-sources") + 1], "project", "the scratch folder is empty: no hook or plugin of the person's");
    assert.equal(stdin, true);
  }
});

// No proxy and an account that never answers: only the budget ends the check.
const hanging = (asked) => createCheckModel({ budgetMs: 40, fetchImpl: noProxy, engines: async () => ["claude:first", "claude:second"], run: (request) => { asked.push(request); return new Promise(() => {}); } });

test("one budget covers the proxy and every account, and running out is not 'nobody there'", async () => {
  const asked = [];
  const model = hanging(asked);
  await assert.rejects(model.ask({ system: "s", user: "u", client: "c", profileId: "owner" }), { code: "checkCut" });
  assert.deepEqual(asked.map(({ engine }) => engine), ["claude:first"], "no second account after the time is up");
  assert.ok(asked[0].timeoutMs > 0 && asked[0].timeoutMs <= 40, "the account's process gets only what is left");
  assert.equal(model.isDown("owner"), false);

  const slowProxy = createCheckModel({
    budgetMs: 40, engines: async () => ["claude"], run: async () => assert.fail("asked after the time was up"),
    fetchImpl: (url, { signal }) => new Promise((resolve, reject) => { signal.addEventListener("abort", () => reject(signal.reason), { once: true }); }),
  });
  await assert.rejects(slowProxy.ask({ system: "s", user: "u", client: "c", profileId: "owner" }), { code: "checkCut" });
});

async function comments(t, deps, options) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const service = new CommentService({
    file: path.join(dir, "comments.json"), now: () => Date.parse("2026-12-25T09:00:00Z"),
    deps: { runStatus: () => "active", productName: () => "Acme", projectDocs: () => "Acme runs on a Mac.", ...deps }, ...options,
  });
  await service.load();
  await service.setNetwork("p1", "youtube", { isOn: true, handle: "@acme", mode: "auto", confirmConsent: true, ownAnswersOn: true, ownMode: "auto", confirmOwnConsent: true }, "Ana");
  await service.startRound("p1", { agentId: "a1", name: "Comments" });
  return service;
}

test("a post dropped by the budget is proposed again: still one card, and no second check", async (t) => {
  const asked = [];
  const service = await comments(t, {}, { checker: createProxyChecker({ model: hanging(asked) }) });
  const proposal = { network: "youtube", url: "https://www.youtube.com/watch?v=slow1", author: "viewer", title: "How do you back up a home server?", publishedAt: "2026-12-24T09:00:00Z", score: 85, reason: "A real question.", text: input.comment };
  const first = await service.propose("p1", proposal, { agentId: "a1" });
  assert.deepEqual([first.status, first.code, first.checkVerdict], ["refused", "checkUnsure", "unsure"]);
  const again = await service.propose("p1", { ...proposal, text: `${input.comment} Test the restore once.` }, { agentId: "a1" });
  assert.equal(again.id, first.id);
  assert.equal(service.store.get("p1").cards.length, 1);
  assert.equal(asked.length, 1);
});

test("an answer under our own post cut by the budget waits for a person, and only once", async (t) => {
  const senders = { youtube: { status: () => ({ connected: true, canWrite: true, handle: "@acme" }), readParentComment: async () => ({ ok: true, owned: true, author: "viewer", text: "Does it run on a Mac?", postKey: "own1" }), reply: async () => assert.fail("sent") } };
  const service = await comments(t, {}, { senders, ownAnswerChecker: createOwnAnswerProxyChecker({ model: hanging([]) }) });
  const proposal = { network: "youtube", url: "https://www.youtube.com/watch?v=own1", parentCommentId: "comment-1", author: "viewer", title: "Our demo", incomingText: "Does it run on a Mac?", text: "Yes, it runs on a Mac." };
  const first = await service.proposeOwnAnswer("p1", proposal, { agentId: "a1" });
  assert.deepEqual([first.status, first.needsPerson, first.escalationCode], ["ready", true, "checkUnsure"]);
  assert.equal((await service.proposeOwnAnswer("p1", proposal, { agentId: "a1" })).id, first.id);
  assert.equal(service.store.get("p1").cards.length, 1);
});
