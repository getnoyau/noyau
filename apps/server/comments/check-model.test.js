// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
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
