// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createEvidenceCheck } from "./fact-evidence.js";
import { MAX_ACTIVE_FACTS, ProjectFacts, rankFacts } from "./project-facts.js";

const DAY = 24 * 60 * 60 * 1000;
const agent = { profileId: "owner", agentId: "noyau-agent-a", name: "Atlas", sessionId: "noyau-agent-a" };
const visitor = { profileId: "other", agentId: "noyau-agent-b", name: "Orbit" };
const person = { profileId: "owner", isPerson: true };

async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-facts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const clock = { now: Date.parse("2026-12-25T10:00:00Z") };
  const make = () => new ProjectFacts({ root, now: () => clock.now, ...options });
  return { root, clock, facts: make(), make };
}

test("a fact on the same subject replaces the old one, which stays in the archives", async (t) => {
  const { facts, make } = await fixture(t);
  const first = await facts.set("p1", { key: "release.live", text: "0.362.0 is live.", kind: "state" }, agent);
  const second = await facts.set("p1", { key: "release.live", text: "0.363.0 is live." }, agent);
  assert.equal(second.replaced, first.fact.id);
  assert.equal(second.fact.kind, "state", "the kind follows the subject");
  assert.deepEqual((await make().list("p1", "owner")).map((fact) => fact.text), ["0.363.0 is live."]);
  assert.equal((await facts.get("p1", first.fact.id, "owner")).supersededBy, second.fact.id);
  assert.equal((await facts.search("p1", "0.362.0", "owner")).find(({ item }) => item.id === first.fact.id).item.status, "archived");
});

test("a state expires after seven days and comes back once confirmed", async (t) => {
  const { facts, clock } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "deploy.freeze", text: "Deployments are frozen.", kind: "state" }, agent);
  await facts.set("p1", { key: "style.commits", text: "Conventional commits." }, agent);
  clock.now += 8 * DAY;
  assert.deepEqual((await facts.list("p1", "owner")).map((item) => item.status), ["expired", "current"]);
  await facts.confirm("p1", fact.id, agent);
  assert.equal((await facts.list("p1", "owner")).find((item) => item.id === fact.id).status, "current");
});

test("an agent cannot lift, reword or time-limit a constraint: a person decides, on the request they read", async (t) => {
  const { facts } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", kind: "constraint" }, agent);
  assert.equal((await facts.archive("p1", fact.id, agent)).request.action, "archive");
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "Deploy freely." }, agent)).request);
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", kind: "state" }, agent)).request);
  assert.ok((await facts.set("p1", { key: "deploy.approval", text: "No deployment without the founder.", days: 1 }, agent)).request);
  assert.equal((await facts.list("p1", "owner"))[0].text, "No deployment without the founder.");
  const [{ request }] = await facts.requests("p1", "owner");
  await assert.rejects(facts.decide("p1", fact.id, true, agent, request.at), { publicCode: "memory-person-only" });
  await assert.rejects(facts.decide("p1", fact.id, true, person, "2020-01-01"), { publicCode: "memory-request-changed" });
  await facts.decide("p1", fact.id, false, person, request.at);
  assert.equal((await facts.requests("p1", "owner")).length, 0);
  await facts.archive("p1", fact.id, agent);
  await facts.decide("p1", fact.id, true, person, (await facts.requests("p1", "owner"))[0].request.at);
  assert.equal((await facts.list("p1", "owner")).length, 0);
});

test("a private fact stays invisible to other profiles, in lists, search, reads and errors", async (t) => {
  const { facts } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "client.name", text: "The client is Acme.", visibility: "private" }, agent);
  assert.equal((await facts.list("p1", "other")).length, 0);
  assert.equal((await facts.list("p1", null)).length, 0);
  assert.equal((await facts.search("p1", "client Acme", "other")).length, 0);
  assert.equal(await facts.get("p1", fact.id, "other"), null);
  await assert.rejects(facts.archive("p1", fact.id, visitor), { publicCode: "memory-fact-not-found" });
  const same = await facts.set("p1", { key: "client.name", text: "The client is Acme." }, visitor);
  assert.deepEqual([same.replaced, same.similar], [null, []], "writing the same thing reveals nothing");
  assert.equal((await facts.list("p1", "owner")).length, 2);
});

test("duplicates are refused, close facts are named, and the number of facts is bounded", async (t) => {
  const { facts } = await fixture(t);
  await facts.set("p1", { key: "tests.where", text: "Playwright runs on the test machine only." }, agent);
  await assert.rejects(facts.set("p1", { key: "tests.place", text: "playwright runs on the  test machine only." }, agent), { publicCode: "memory-fact-duplicate" });
  assert.equal((await facts.set("p1", { key: "tests.playwright", text: "Playwright runs on the test machine, never here." }, agent)).similar[0].key, "tests.where");
  for (let index = 2; index < MAX_ACTIVE_FACTS; index += 1) await facts.set("p1", { key: `k${index}`, text: `Fact number ${index}` }, agent);
  await assert.rejects(facts.set("p1", { key: "one.more", text: "Too many" }, agent), { publicCode: "memory-facts-full" });
  await facts.set("p1", { key: "k5", text: "Replacing is still possible" }, agent);
});

test("invalid facts are refused with a reason", async (t) => {
  const { facts } = await fixture(t);
  const refused = (input, publicCode) => assert.rejects(facts.set("p1", { key: "ok.key", text: "Text", ...input }, agent), { publicCode });
  await refused({ key: "Bad key" }, "memory-fact-key");
  await refused({ text: "x".repeat(401) }, "memory-fact-text");
  await refused({ kind: "rumour" }, "memory-fact-kind");
  await refused({ days: 0 }, "memory-fact-expiry");
  await refused({ commit: "--all" }, "memory-fact-commit");
  await refused({ files: ["../secret"] }, "memory-fact-files");
  await assert.rejects(facts.set(null, { key: "ok.key", text: "Text" }, agent), { publicCode: "memory-project-missing" });
  await assert.rejects(facts.list("../p1", "owner"), { publicCode: "memory-project-missing" });
});

test("concurrent writes all land, and a damaged file falls back to the previous copy", async (t) => {
  const { facts, make, root } = await fixture(t);
  await Promise.all(Array.from({ length: 12 }, (_, index) => facts.set("p1", { key: `key${index}`, text: `Text ${index}` }, agent)));
  assert.equal((await make().list("p1", "owner")).length, 12);
  await fs.writeFile(path.join(root, "p1.json"), '{"facts":[');
  assert.equal((await make().list("p1", "owner")).length, 11);
});

test("a fact whose commit or file is gone is no longer presented as true", async (t) => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-facts-git-"));
  t.after(() => fs.rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  await fs.writeFile(path.join(repo, "deploy.sh"), "true\n");
  git("add", ".");
  git("commit", "-qm", "first");
  const { facts } = await fixture(t, { checkEvidence: createEvidenceCheck({ folderOf: () => repo, now: (() => { let time = 0; return () => { time += 11 * 60_000; return time; }; })() }) });
  await facts.set("p1", { key: "a.commit", text: "Known commit", commit: git("rev-parse", "--short", "HEAD") }, agent);
  await facts.set("p1", { key: "b.commit", text: "Unknown commit", commit: "deadbeef" }, agent);
  await facts.set("p1", { key: "c.file", text: "Deploy with deploy.sh", files: ["deploy.sh"] }, agent);
  assert.deepEqual((await facts.list("p1", "owner")).map((fact) => fact.status), ["current", "unproven", "current"]);
  await fs.rm(path.join(repo, "deploy.sh"));
  assert.equal((await facts.list("p1", "owner"))[2].status, "unproven");
});

test("a folder git cannot read holds nothing against a fact", async () => {
  const check = createEvidenceCheck({ folderOf: () => os.tmpdir() });
  assert.equal((await check("p1", [{ id: "f_1", source: { commit: "deadbeef", files: [] } }])).size, 0);
});

test("constraints come first, then states, then what is closest to the work", () => {
  const fact = (id, kind, text) => ({ id, kind, key: id, text, verifiedAt: "2026-12-25" });
  const ranked = rankFacts([fact("a", "decision", "Colours of the site"), fact("b", "howto", "Import invoices from the bank"), fact("c", "state", "Live"), fact("d", "constraint", "Never push main")], "fix the bank import");
  assert.deepEqual(ranked.map((item) => item.id), ["d", "c", "b", "a"]);
});

async function dated(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-facts-dated-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const clock = { now: Date.UTC(2026, 11, 25) };
  return { clock, facts: new ProjectFacts({ root, now: () => clock.now }), alex: { profileId: "alex", name: "Alex", isPerson: true } };
}
const DAYS = 24 * 60 * 60 * 1000;

test("correcting a fact keeps its expiry, evidence and duration", async (t) => {
  const { clock, facts, alex } = await dated(t);
  for (const kind of ["constraint", "state"]) {
    const { fact } = await facts.set("p", { key: `${kind}.one`, kind, text: "Frist wording.", days: 30, commit: "abcdef1", files: ["a.js"] }, alex);
    clock.now += 10 * DAYS;
    const { fact: edited } = await facts.edit("p", fact.id, { text: `First wording of the ${kind}.` }, alex);
    assert.deepEqual([edited.expiresAt, edited.source.commit, edited.source.files, edited.kind], [fact.expiresAt, "abcdef1", ["a.js"], kind]);
    const { fact: confirmed } = await facts.confirm("p", edited.id, alex);
    assert.equal(Date.parse(confirmed.expiresAt), clock.now + 30 * DAYS, "still 30 days once confirmed");
  }
  const { fact } = await facts.set("p", { key: "state.two", kind: "state", text: "Beta is open." }, alex);
  assert.equal((await facts.edit("p", fact.id, { text: "Beta stays open.", kind: "decision" }, alex)).fact.expiresAt, null);
});

test("a restored fact keeps an expiry still ahead, and comes back as expired otherwise", async (t) => {
  const { clock, facts, alex } = await dated(t);
  const { fact } = await facts.set("p", { key: "rule.one", kind: "constraint", text: "A rule.", days: 30, commit: "abcdef1" }, alex);
  await facts.archive("p", fact.id, alex);
  clock.now += 10 * DAYS;
  const { fact: restored } = await facts.restore("p", fact.id, null, alex);
  assert.deepEqual([restored.expiresAt, restored.source.commit], [fact.expiresAt, "abcdef1"]);
  assert.deepEqual([(await facts.list("p", "alex"))[0].status, (await facts.archived("p", "alex")).length], ["current", 0]);
  await facts.archive("p", restored.id, alex);
  clock.now += 40 * DAYS;
  await facts.restore("p", restored.id, null, alex);
  const [late] = await facts.list("p", "alex");
  assert.deepEqual([late.status, late.expiresAt], ["expired", fact.expiresAt]);
});

test("an agent asks before it changes or archives what a person wrote, restored, approved, confirmed or pinned", async (t) => {
  const { facts } = await fixture(t);
  const by = (list, key) => list.find((fact) => fact.key === key);
  await facts.set("p1", { key: "written.one", text: "Two reviewers per change." }, person);
  await facts.edit("p1", (await facts.set("p1", { key: "edited.one", text: "Tabs." }, agent)).fact.id, { text: "Spaces." }, person);
  await facts.pin("p1", (await facts.set("p1", { key: "pinned.one", text: "Releases on Monday." }, agent)).fact.id, true, person);
  const { fact: old } = await facts.set("p1", { key: "restored.one", text: "Blue buttons." }, agent);
  await facts.archive("p1", old.id, agent);
  assert.equal((await facts.restore("p1", old.id, null, person)).fact.source.approvedBy, "owner");
  const { fact: rule } = await facts.set("p1", { key: "approved.one", kind: "constraint", text: "No release on Friday." }, agent);
  await facts.set("p1", { key: "approved.one", kind: "decision", text: "Releases on any day." }, agent);
  await facts.decide("p1", rule.id, true, person, (await facts.requests("p1", "owner"))[0].request.at);
  const { fact: checked } = await facts.set("p1", { key: "confirmed.one", text: "Backups run at night." }, agent);
  assert.equal((await facts.confirm("p1", checked.id, person)).fact.source.approvedBy, "owner");
  // An agent that confirms it afterwards does not take that away.
  assert.equal((await facts.confirm("p1", checked.id, visitor)).fact.source.approvedBy, "owner");

  const before = await facts.list("p1", "owner");
  assert.equal(before.length, 6);
  for (const { key, id, text } of before) {
    // Repeating the words is free, but does not make the fact the agent's own.
    const repeated = await facts.set("p1", { key, text, commit: "deadbeef" }, agent);
    assert.deepEqual([repeated.request, repeated.fact.id, repeated.fact.source.commit], [undefined, id, by(before, key).source.commit], key);
    assert.equal((await facts.set("p1", { key, text, days: 1 }, agent)).request.action, "replace", `${key}: an earlier end`);
    assert.equal((await facts.archive("p1", id, agent)).request.action, "archive", key);
    assert.equal((await facts.set("p1", { key, text: `Other words for ${key}` }, agent)).request.action, "replace", key);
    const asked = by(await facts.requests("p1", "owner"), key);
    assert.deepEqual([asked.text, asked.request.text], [text, `Other words for ${key}`], "the request shows both texts");
  }
  assert.deepEqual((await facts.list("p1", "owner")).map((fact) => [fact.id, fact.text, fact.isPinned]), before.map((fact) => [fact.id, fact.text, fact.isPinned]));

  // Once the person agrees, the new text keeps the pin, and stays protected.
  const pinned = by(await facts.requests("p1", "owner"), "pinned.one");
  const { fact: agreed } = await facts.decide("p1", pinned.id, true, person, pinned.request.at);
  assert.deepEqual([agreed.text, agreed.isPinned], ["Other words for pinned.one", true]);
  assert.ok((await facts.archive("p1", agreed.id, agent)).request);
});

test("an agent still replaces and archives an ordinary fact of another agent", async (t) => {
  const { facts } = await fixture(t);
  const { fact } = await facts.set("p1", { key: "tests.where", text: "Tests run here." }, agent);
  await facts.confirm("p1", fact.id, agent);
  const next = await facts.set("p1", { key: "tests.where", text: "Tests run on the test machine." }, visitor);
  assert.deepEqual([next.request, next.replaced, next.fact.isPinned], [undefined, fact.id, false]);
  assert.equal((await facts.archive("p1", next.fact.id, agent)).archived, next.fact.id);
});
