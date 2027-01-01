// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlaybookService, plan, validatePlaybook } from "./playbooks.js";
import { catalogCard, defaultSettings } from "../../packages/shared/playbook-plan.js";

const CATALOG = new URL("../../playbooks/", import.meta.url);
const read = async (id) => JSON.parse(await fs.readFile(new URL(`${id}.json`, CATALOG), "utf8"));
const TEXT = "Hello, we make Atlas.\n\nAsk us anything & more.";

async function start(id, { edit = (book) => book } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-moments-"));
  const catalogDir = path.join(dir, "catalog");
  const root = path.join(dir, "repo");
  await fs.mkdir(catalogDir);
  await fs.mkdir(root);
  const write = (book) => fs.writeFile(path.join(catalogDir, `${id}.json`), JSON.stringify(book));
  await write(edit(await read(id)));
  const heard = [];
  const service = new PlaybookService({ file: path.join(dir, "playbooks.json"), catalogDir, now: () => 1_000, deps: {
    project: () => ({ id: "p1", name: "Atlas", rootPath: root }), vaultNames: async () => ({ entries: [] }), agents: async () => [], automations: async () => [],
    startAgent: async (_profileId, input) => { heard.push(input.prompt); return { thread: { id: "agent-1" } }; }, sendAgent: async (_profileId, _id, message) => { heard.push(message); }, chromeConnected: () => true,
  } });
  await service.load();
  const { run } = await service.apply("me", "p1", id);
  return { root, heard, service, runId: run.id, launch: () => service.launch("p1", run.id), write, view: () => service.view(service.owned("p1", run.id)),
    agent: (step, note = "Done.") => service.setStep("p1", run.id, step, { state: "done", note, by: "agent" }), give: (step, values) => service.prepare("p1", run.id, step, values),
    cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}
const momentsOf = (view) => view.moments.map((moment) => [moment.id, moment.isReady, moment.isDone]);

test("Reddit and Threads leave two moments to the person, and no Zernio, unless they choose more", async () => {
  for (const id of ["reddit-account", "threads-account"]) {
    const book = await read(id);
    const card = catalogCard(book);
    assert.equal(card.founderActions, 2, id);
    assert.equal(card.approvals, 0, id);
    assert.equal(plan(book, defaultSettings(book)).access.length, 0, id);
    const extra = { id: "more", kind: "founder", title: { en: "One more thing" } };
    assert.throws(() => validatePlaybook({ ...book, steps: [...book.steps, extra] }), /outside the moments/);
  }
});

test("a Reddit run: the agent hands over the username and the post, the person signs up and publishes, the profile can wait", async () => {
  const run = await start("reddit-account");
  try {
    await run.launch();
    assert.match(run.heard[0], /prepare pbr-\w+ signup --value username=/);
    await assert.rejects(run.agent("handles"), /still misses username/);
    await assert.rejects(run.give("signup", { username: ["at"] }), /not a valid username/);
    await run.give("signup", { username: ["Atlas", "Atlas_App"] });
    await run.agent("handles");
    assert.deepEqual(momentsOf(run.view()), [["signup", true, false], ["first-post", false, false]]);

    await run.agent("communities");
    await run.give("first-post", { community: "SideProject", title: "Atlas & co: 100% ours?", text: TEXT });
    await run.agent("post");
    await assert.rejects(run.service.finishMoment("p1", run.runId, "signup", { answer: "" }), /not valid/);
    await run.service.finishMoment("p1", run.runId, "signup", { answer: "Atlas_App" });
    assert.match(run.heard.at(-1), /Username taken on Reddit: Atlas_App/);
    const post = run.view().steps.find((step) => step.id === "first-post");
    const link = new URL(post.url);
    assert.equal(link.origin + link.pathname, "https://www.reddit.com/r/SideProject/submit");
    assert.deepEqual(Object.fromEntries(link.searchParams), { type: "TEXT", title: "Atlas & co: 100% ours?", text: TEXT });

    await run.service.finishMoment("p1", run.runId, "first-post");
    await run.give("profile", { displayName: "Atlas", description: "The official account.", link: "https://example.com" });
    for (const step of ["bio", "report", "comments"]) await run.agent(step);
    await fs.mkdir(path.join(run.root, ".noyau/social/reddit"), { recursive: true });
    await fs.writeFile(path.join(run.root, ".noyau/social/reddit/reddit-avatar.png"), "png");
    assert.equal((await run.service.preparedFile("p1", run.runId, "profile")).name, "reddit-avatar.png");
    await run.service.inventory(run.service.owned("p1", run.runId));
    const done = run.view();
    assert.deepEqual([done.status, done.progress.percent, done.founder.left], ["done", 100, 0], "the optional profile page holds nothing back");
    assert.equal(done.steps.find((step) => step.id === "profile").state, "todo");
  } finally { await run.cleanup(); }
});

test("a text too long for a link stays ready to copy, and a picture outside the project is never served", async () => {
  const run = await start("reddit-account");
  try {
    await run.launch();
    await run.give("first-post", { community: "SideProject", title: "Atlas", text: "long ".repeat(1500) });
    const step = run.view().steps.find((item) => item.id === "first-post");
    assert.deepEqual([...new URL(step.url).searchParams.keys()], ["type", "title"]);
    assert.equal(step.prepared.text[0].length, 7499);
    const outside = path.join(path.dirname(run.root), "outside.png");
    await fs.writeFile(outside, "secret");
    await fs.mkdir(path.join(run.root, ".noyau/social/reddit"), { recursive: true });
    await fs.symlink(outside, path.join(run.root, ".noyau/social/reddit/reddit-avatar.png"));
    await assert.rejects(run.service.preparedFile("p1", run.runId, "profile"), /not ready yet/);
  } finally { await run.cleanup(); }
});

test("a Threads run: the agent stops before Join, and the person publishes from Threads' own link", async () => {
  const run = await start("threads-account");
  try {
    await run.launch();
    assert.match(run.heard[0], /Never press Join/);
    for (const step of ["instagram", "bio"]) await run.agent(step);
    assert.deepEqual([run.view().moments[0].hand, run.view().moments[0].isReady], ["agent", false]);
    await assert.rejects(run.service.finishMoment("p1", run.runId, "signup"), /agent closes this moment/);
    await run.agent("signup", "The profile is open.");
    await run.give("first-post", { text: TEXT });
    await run.agent("post");
    assert.deepEqual(momentsOf(run.view()), [["signup", false, true], ["first-post", true, false]]);
    const link = new URL(run.view().steps.find((step) => step.id === "first-post").url);
    assert.equal(link.origin + link.pathname, "https://www.threads.com/intent/post");
    assert.equal(link.searchParams.get("text"), TEXT);
    await run.service.finishMoment("p1", run.runId, "first-post");
    for (const step of ["profile", "report", "comments"]) await run.agent(step);
    assert.equal(run.view().status, "done");
  } finally { await run.cleanup(); }
});

test("a run started on the older recipe takes the new one, with its answers and its finished steps", async () => {
  const run = await start("reddit-account");
  try {
    await run.launch();
    const saved = run.service.owned("p1", run.runId);
    Object.assign(saved, { version: 1, settings: { ...saved.settings, pro: "yes" } });
    Object.assign(saved.steps.handles, { state: "waiting", note: "Atlas, Atlas_App" });
    Object.assign(saved.steps.bio, { state: "done", by: "founder", note: "The official account." });
    Object.assign(saved.steps.communities, { state: "done", by: "agent" });
    saved.steps.credentials = { state: "todo" };
    run.heard.length = 0;
    await run.service.inventory(saved);
    await run.service.inventory(saved);
    const view = run.view();
    const stateOf = (id) => view.steps.find((step) => step.id === id)?.state;
    assert.equal(view.updatedFrom, 1);
    assert.equal(view.settings.pro, "yes");
    // The approval is gone and the texts must reach the person's page: the agent gives both again from its notes.
    assert.deepEqual(["handles", "bio", "communities", "credentials"].map(stateOf), ["todo", "todo", "done", undefined]);
    assert.equal(view.steps.find((step) => step.id === "bio").note, "The official account.");
    assert.equal(view.founder.left, 2);
    assert.equal(run.heard.length, 1, "the agent is told once");
    assert.match(run.heard[0], /new version/);
  } finally { await run.cleanup(); }
});
