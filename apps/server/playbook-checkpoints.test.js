// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlaybookService, validatePlaybook } from "./playbooks.js";
import { checkpointOf, failingChecks, proofKind } from "./playbook-checkpoints.js";

const t = (en) => ({ en, fr: en, es: en, de: en });
const BOOK = {
  id: "ck", title: t("Checkpoints"), settings: [],
  steps: [
    { id: "a", kind: "auto", title: t("Make A"), detect: { files: ["a.txt"] } },
    { id: "b", kind: "auto", needs: ["a"], title: t("Make B"), detect: { files: ["b.txt"] } },
    { id: "c", kind: "auto", needs: ["b"], check: "text", optional: true, title: t("Write C") },
    { id: "d", kind: "auto", check: "proof", needs: ["c"], title: t("Publish D") },
    { id: "e", kind: "founder", needs: ["d"], title: t("Founder E") },
  ],
};

async function fixture(extraDeps = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-checkpoints-"));
  await fs.mkdir(path.join(dir, "catalog")); await fs.mkdir(path.join(dir, "repo"));
  await fs.writeFile(path.join(dir, "catalog", "ck.json"), JSON.stringify(BOOK));
  const clock = { at: 1_000_000 };
  const told = [], stuck = [], asked = [];
  const deps = {
    project: () => ({ rootPath: path.join(dir, "repo") }), vaultNames: async () => ({ entries: [] }),
    sendAgent: async (_profile, id, message) => { told.push({ id, message }); }, notifyStuck: (_run, info) => stuck.push(info), notifyQuestion: (_run, question) => asked.push(question),
    checkUrl: async () => true, ...extraDeps,
  };
  const service = new PlaybookService({ file: path.join(dir, "p.json"), catalogDir: path.join(dir, "catalog"), deps, now: () => clock.at });
  await service.load();
  const { run } = await service.apply("me", "p1", "ck", {});
  const live = service.store.get(run.id);
  Object.assign(live, { launchedAt: clock.at, agentIds: { worker: "ag1" } });
  const write = (name) => fs.writeFile(path.join(dir, "repo", name), "x");
  const remove = (name) => fs.rm(path.join(dir, "repo", name), { force: true });
  return { dir, service, live, clock, told, stuck, asked, write, remove, end: () => fs.rm(dir, { recursive: true, force: true }) };
}

test("proofs are told apart and a failing check says what is missing", () => {
  assert.deepEqual(proofKind("https://example.test/x"), { kind: "url", value: "https://example.test/x" });
  assert.deepEqual(proofKind("vault:STRIPE_KEY"), { kind: "vault", value: "STRIPE_KEY" });
  assert.deepEqual(proofKind("file:docs/a.md"), { kind: "file", value: "docs/a.md" });
  assert.equal(proofKind("I did it").kind, "text");
  const facts = { secrets: new Set(), files: new Set(), urls: new Set(), automations: new Set() };
  assert.deepEqual(failingChecks({ secrets: ["K"], files: ["a.txt"], urls: ["https://e.test"] }, facts), ["vault entry K is missing", "none of the files exists: a.txt", "https://e.test does not answer"]);
});

test("a restarted run resumes at the first step whose check fails, never from the start", async () => {
  const f = await fixture();
  try {
    await f.write("a.txt");
    const result = await f.service.checkpoint(f.live, { startup: true });
    assert.deepEqual(result.byHand, ["a"], "A exists: verified done without redoing it");
    assert.equal(f.live.steps.a.state, "done");
    assert.equal(result.checkpoint.stepId, "b");
    assert.equal(checkpointOf(f.service.book("ck"), f.live).id, "b");
    assert.equal(f.told.length, 1);
    assert.match(f.told[0].message, /Resume at step "Make B" \(b\)/);
    assert.match(f.told[0].message, /never start again/);
  } finally { await f.end(); }
});

test("a step the founder did by hand is noticed through its check and the agent continues", async () => {
  const f = await fixture();
  try {
    await f.write("a.txt");
    await f.service.checkpoint(f.live, { startup: true });
    f.told.length = 0;
    await f.write("b.txt");
    f.clock.at += 60_000;
    const result = await f.service.checkpoint(f.live);
    assert.deepEqual(result.byHand, ["b"]);
    assert.equal(f.live.steps.b.by, "inventory");
    assert.equal(result.checkpoint.stepId, "c");
    assert.match(f.told[0].message, /"Make B" \(b\) was done by hand/);
    assert.match(f.told[0].message, /Resume at step "Write C" \(c\)/);
  } finally { await f.end(); }
});

test("a done step reopens only when its check fails twice, minutes apart, and the run says why", async () => {
  const f = await fixture();
  try {
    await f.write("a.txt");
    await f.service.checkpoint(f.live, { startup: true });
    await f.remove("a.txt");
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.live.steps.a.state, "done", "one failure is not enough: a page down for a minute undoes nothing");
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.live.steps.a.state, "done", "still inside the gap");
    f.clock.at += 3 * 60_000;
    const result = await f.service.checkpoint(f.live);
    assert.deepEqual(result.reopened, ["a"]);
    assert.equal(f.live.steps.a.state, "todo");
    assert.match(f.live.steps.a.note, /Reopened: its check failed twice \(none of the files exists: a\.txt\)/);
    assert.equal(result.checkpoint.stepId, "a");
    // It comes back by itself the moment the check passes again, and the failing mark is cleared.
    await f.write("a.txt");
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.live.steps.a.state, "done");
  } finally { await f.end(); }
});

test("an agent closes a step only with a proof that holds", async () => {
  const urls = new Set(["https://ok.test/page"]);
  const f = await fixture({ checkUrl: async (url) => urls.has(url) });
  try {
    await f.write("a.txt"); await f.write("b.txt");
    await f.service.checkpoint(f.live, { startup: true });
    const close = (step, extra) => f.service.setStep("p1", f.live.id, step, { state: "done", by: "agent", ...extra });
    // A step with a text check wants words; a step that asks for a proof wants something verifiable.
    await assert.rejects(close("c"), /say in a few words/);
    assert.equal((await close("c", { note: "C written" })).steps.find((step) => step.id === "c").state, "done");
    await assert.rejects(close("d", { proof: "done, trust me" }), /needs a proof that can be checked/);
    await assert.rejects(close("d", { proof: "https://down.test/x" }), /does not answer/);
    await assert.rejects(close("d", { proof: "file:missing.md" }), /does not exist in the project/);
    await assert.rejects(close("d", { proof: "vault:NOPE" }), /vault entry NOPE is missing/);
    await assert.rejects(close("d", { proof: "file:../escape.md" }), /does not exist/);
    const view = await close("d", { proof: "https://ok.test/page" });
    assert.deepEqual(view.steps.find((step) => step.id === "d").proof, { kind: "url", value: "https://ok.test/page" });
    // A step with its own check ignores words: its check decides.
    await f.remove("a.txt");
    await assert.rejects(close("a", { note: "done" }), /its check does not pass yet: none of the files exists/);
  } finally { await f.end(); }
});

test("a step that fails twice opens one question with choices, and each choice does what it says", async () => {
  const f = await fixture();
  try {
    await f.write("a.txt"); await f.write("b.txt");
    await f.service.checkpoint(f.live, { startup: true });
    const failed = (note) => f.service.setStep("p1", f.live.id, "c", { state: "failed", by: "agent", note });
    const first = await failed("the site refused the login");
    assert.match(first.steps.find((step) => step.id === "c").hint, /Try another way/);
    assert.equal(f.asked.length, 0, "the first failure only asks the agent to try again another way");
    const second = await failed("still refused");
    assert.equal(f.asked.length, 1);
    const question = f.asked[0];
    assert.match(question.question, /Step "Write C" failed twice: still refused/);
    assert.deepEqual(question.options, ["Retry", "I did it myself", "Skip this step"], "C is optional: it can be skipped");
    assert.equal(second.questions.length, 1);
    await failed("again");
    assert.equal(f.asked.length, 1, "one question per failing step, never a pile");
    await f.service.answer("p1", f.live.id, question.id, { option: "Retry" });
    assert.equal(f.live.steps.c.state, "todo");
    assert.equal(f.live.steps.c.attempts, 0);
    // A step that can be checked: "I did it myself" runs the check, and a failing check sends it back with the reason.
    await f.remove("b.txt");
    f.live.steps.b = { state: "todo", by: null, at: null, note: "" };
    await f.service.setStep("p1", f.live.id, "b", { state: "failed", by: "agent", note: "x" });
    await f.service.setStep("p1", f.live.id, "b", { state: "failed", by: "agent", note: "y" });
    const askedB = f.asked.at(-1);
    assert.deepEqual(askedB.options, ["Retry", "I did it myself"], "B is not optional: no skip");
    await f.service.answer("p1", f.live.id, askedB.id, { option: "I did it myself" });
    assert.equal(f.live.steps.b.state, "todo");
    assert.match(f.live.steps.b.note, /Founder says done, but none of the files exists: b\.txt/);
  } finally { await f.end(); }
});

test("a run that stops moving is resumed once, then reported once, and any progress resets it", async () => {
  const f = await fixture();
  try {
    await f.write("a.txt");
    await f.service.checkpoint(f.live, { startup: true });
    f.told.length = 0;
    f.clock.at += 6 * 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.told.length, 1);
    assert.match(f.told[0].message, /has not moved for 6 minutes\. Resume at step "Make B"/);
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.told.length, 1, "the agent is not nagged every tick");
    assert.equal(f.stuck.length, 0);
    f.clock.at += 20 * 60_000;
    await f.service.checkpoint(f.live);
    await f.service.checkpoint(f.live);
    assert.deepEqual(f.stuck, [{ stepId: "b", title: "Make B", minutes: 27 }], "notified once");
    assert.equal(f.service.view(f.live).stuck, true);
    await f.write("b.txt");
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.service.view(f.live).stuck, false, "progress clears it");
    // The founder's own turn is never "stuck": nothing is reported while the run waits for them.
    f.live.steps.c = { state: "done", by: "agent", at: 1, note: "" }; f.live.steps.d = { state: "done", by: "agent", at: 1, note: "" };
    f.stuck.length = 0;
    f.clock.at += 60 * 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(f.stuck.length, 0);
  } finally { await f.end(); }
});

// The steps nobody can check by machine yet: closed on the agent's words. The list may only shrink: a step that gains a real check
// is removed from it, and adding one here has to be a conscious edit of playbook-text-checks.json.
test("the catalogue lists every step closed on words alone", async () => {
  const catalog = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "playbooks");
  const found = [];
  for (const name of (await fs.readdir(catalog)).filter((file) => file.endsWith(".json")).sort()) {
    const book = JSON.parse(await fs.readFile(path.join(catalog, name), "utf8"));
    for (const step of book.steps) {
      if (step.check === "text") { assert.equal(step.detect, undefined, `${book.id}/${step.id}: a step with a check of its own does not take words`); found.push(`${book.id}/${step.id}`); }
      else if (step.kind === "auto" && !step.detect && !step.access && step.check !== "proof") assert.fail(`${book.id}/${step.id}: an agent step needs a detect, an access, or an explicit check ("proof" or "text")`);
    }
  }
  const expected = JSON.parse(await fs.readFile(new URL("./playbook-text-checks.json", import.meta.url), "utf8"));
  assert.deepEqual(found, expected, "the list of text-only steps changed: update playbook-text-checks.json (it should only shrink)");
});

test("a stopped agent is restarted once per checkpoint without the founder, who hears only when the restart fails", async () => {
  const state = { value: "stopped" }; const restarts = []; const down = []; let failRestart = false;
  const f = await fixture({
    agentState: async () => state.value,
    restartAgent: async (_profile, id, info) => { restarts.push({ id, ...info }); if (failRestart) throw new Error("no session"); },
    notifyAgentDown: (_run, info) => down.push(info),
  });
  try {
    await f.write("a.txt");
    await f.service.checkpoint(f.live, { startup: true });
    assert.deepEqual(restarts, [{ id: "ag1", state: "stopped" }], "restarted at the first pass, before any message");
    assert.equal(f.live.agentDown, false);
    state.value = "available";
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(restarts.length, 1, "alive again: nothing more to do");
    assert.match(f.told.at(-1).message, /Resume at step "Make B"/, "and it is told where to resume");
    // It dies again at the same checkpoint: a new outage, restarted again without the founder; the third relapse means the restart does not hold.
    for (let relapse = 2; relapse <= 3; relapse++) {
      state.value = "stopped";
      f.clock.at += 60_000;
      await f.service.checkpoint(f.live);
      assert.equal(restarts.length, relapse, "restarted again");
      assert.equal(f.live.agentDown, false);
      state.value = "available";
      f.clock.at += 60_000;
      await f.service.checkpoint(f.live);
    }
    state.value = "stopped";
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    await f.service.checkpoint(f.live);
    assert.equal(restarts.length, 3, "three tries per checkpoint");
    assert.deepEqual(down, [{ stepId: "b", title: "Make B", state: "stopped" }]);
    assert.equal(f.service.view(f.live).agentDown, true);
    // Progress opens a new checkpoint: the agent may be restarted again, and the alarm clears. A restart that throws tells the founder at once.
    await f.write("b.txt");
    failRestart = true;
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(restarts.length, 4);
    assert.equal(down.length, 2, "a failing restart is reported");
    assert.equal(down[1].stepId, "c");
    // A limited agent goes through the same door, so the account switch can act.
    state.value = "limited";
    f.live.watch.restartedFor = null; f.live.watch.agentDownNotified = false; failRestart = false;
    f.clock.at += 60_000;
    await f.service.checkpoint(f.live);
    assert.equal(restarts.at(-1).state, "limited");
  } finally { await f.end(); }
});

test("a detect key nobody can verify is refused, so no step can be stuck behind a check that never passes", () => {
  const book = { id: "ck", title: t("X"), steps: [{ id: "a", kind: "auto", title: t("A"), detect: { review: "banner" } }] };
  assert.throws(() => validatePlaybook(book), /detect\.review is not a known check/);
  assert.throws(() => validatePlaybook({ ...book, steps: [{ ...book.steps[0], detect: {} }] }), /detect is empty/);
  assert.doesNotThrow(() => validatePlaybook({ ...book, steps: [{ ...book.steps[0], detect: { files: ["a.txt"] } }] }));
});

test("a check that only the detect verdict can judge never counts as passed by default", async () => {
  const f = await fixture();
  try {
    // A project agent check with no matching agent: the step must not be marked done by the watchdog.
    const book = f.service.book("ck");
    book.steps.push({ id: "z", kind: "auto", needs: ["a"], title: t("Z"), detect: { agent: ["nobody"] } });
    f.live.steps.z = { state: "todo", by: null, at: null, note: "" };
    await f.write("a.txt");
    const result = await f.service.checkpoint(f.live, { startup: true });
    assert.equal(result.byHand.includes("z"), false);
    assert.equal(f.live.steps.z.state, "todo");
    await assert.rejects(f.service.setStep("p1", f.live.id, "z", { state: "done", by: "agent" }), /no agent of the project matches/);
  } finally { await f.end(); }
});

test("a page behind a bot wall still counts as existing, a missing one does not", async () => {
  const status = { "/ok": 200, "/wall": 403, "/linkedin": 999, "/gone": 404, "/broken": 500 };
  const f = await fixture({ checkUrl: undefined, pageStatus: async (url) => status[new URL(url).pathname] });
  try {
    const results = await Promise.all(Object.keys(status).map((route) => f.service.urlOk(`https://shop.example.com${route}`)));
    assert.deepEqual(results, [true, true, true, false, false]);
  } finally { await f.end(); }
});

test("an agent's proof never tells which services answer on the local network", async () => {
  const { createServer } = await import("node:http");
  const asked = [];
  const server = createServer((request, response) => { asked.push(request.url); response.end(); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const f = await fixture({ checkUrl: undefined });
  try {
    for (const host of ["127.0.0.1", "localhost", "[::1]"]) assert.equal(await f.service.urlOk(`http://${host}:${port}/admin`), false, host);
    assert.deepEqual(asked, []);
  } finally { server.close(); await f.end(); }
});

test("a step that waits for the founder's approval is never closed by its check alone", async () => {
  const f = await fixture();
  try {
    f.service.book("ck").steps.push({ id: "g", kind: "auto", gate: "approve", title: t("Gated"), detect: { files: ["g.txt"] } });
    f.live.steps.g = { state: "todo", by: null, at: null, note: "" };
    await f.write("g.txt");
    await f.service.checkpoint(f.live, { startup: true });
    assert.equal(f.live.steps.g.state, "todo", "the file exists, but the founder still approves");
    // The agent proves its part (the file exists) and the step goes to the founder, not to done.
    const view = await f.service.setStep("p1", f.live.id, "g", { state: "done", by: "agent" });
    assert.equal(view.steps.find((step) => step.id === "g").state, "waiting");
  } finally { await f.end(); }
});

test("the most used playbooks close their key steps on a real check or a verifiable proof", async () => {
  const catalog = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "playbooks");
  const read = async (id) => JSON.parse(await fs.readFile(path.join(catalog, `${id}.json`), "utf8"));
  const step = (book, id) => book.steps.find((item) => item.id === id);
  for (const id of ["instagram-account", "tiktok-account", "x-account", "facebook-page", "linkedin-page", "youtube-channel"]) {
    const book = await read(id);
    for (const name of ["signup", "profile", "report"]) assert.equal(step(book, name).check, "proof", `${id}/${name}`);
    assert.ok(step(book, "assets").detect.files.length, `${id}/assets`);
    assert.ok(step(book, "credentials").detect.credential, `${id}/credentials`);
  }
  for (const [id, network] of [["x-account", "x"], ["youtube-channel", "youtube"], ["facebook-page", "facebook"], ["linkedin-page", "linkedin"]]) {
    assert.deepEqual(step(await read(id), "banner").detect, { files: [`.noyau/social/${network}/${network}-banner.png`] });
  }
  const landing = await read("landing-site");
  for (const name of ["preview", "domain"]) assert.equal(step(landing, name).check, "proof", `landing-site/${name}`);
  for (const id of ["app-store", "google-play"]) assert.deepEqual(step(await read(id), "review-account").detect, { secrets: ["REVIEW_ACCOUNT_CODE"] }, id);
});

test("a step closed by the founder's approval needs no proof, and a step that declares no check keeps the agent's note", async () => {
  const f = await fixture();
  try {
    const book = f.service.book("ck");
    book.steps.push({ id: "g", kind: "auto", gate: "approve", title: t("Gated") }, { id: "u", kind: "auto", title: t("Undeclared") });
    for (const id of ["g", "u"]) f.live.steps[id] = { state: "todo", by: null, at: null, note: "" };
    const gated = await f.service.setStep("p1", f.live.id, "g", { state: "done", by: "agent" });
    assert.equal(gated.steps.find((step) => step.id === "g").state, "waiting", "submitted for approval: the approval is the check");
    assert.equal((await f.service.setStep("p1", f.live.id, "u", { state: "done", by: "agent" })).steps.find((step) => step.id === "u").state, "done", "no check declared: nothing to refuse");
    assert.equal((await f.service.setStep("p1", f.live.id, "u", { state: "done", by: "agent", note: "done as asked" })).steps.find((step) => step.id === "u").state, "done");
  } finally { await f.end(); }
});

test("the profiles a project's own account playbooks proved: finished steps only, of the playbook's network, and of no other project", async () => {
  const f = await fixture();
  try {
    const { books } = f.service;
    books.set("yt", { ...BOOK, id: "yt", form: { network: "youtube" } });
    books.set("tk", { ...BOOK, id: "tk", form: { network: "tiktok" } });
    const step = (value, over = {}) => ({ state: "done", by: "agent", at: 1, proof: { kind: "url", value }, ...over });
    const put = (id, projectId, playbookId, steps, over = {}) => f.service.store.set(id, { id, projectId, playbookId, status: "active", startedAt: 1, steps, ...over });
    const channel = "https://www.youtube.com/@atlas.tv";
    await put("r1", "p2", "yt", { signup: step("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv"), profile: step(channel, { at: 2 }), report: step("https://www.youtube.com/watch?v=abc123DEF45", { at: 3 }) });
    assert.deepEqual(f.service.provenProfiles("p2"), [channel], "a run that is not over, its last profile: a video is none");
    assert.deepEqual(f.service.provenProfiles("p3"), [], "another project");
    await put("r2", "p2", "tk", { profile: step("https://www.tiktok.com/@atlas"), report: step("https://www.youtube.com/@somebody", { at: 5 }) }, { status: "done", startedAt: 2 });
    assert.deepEqual(f.service.provenProfiles("p2"), [channel, "https://www.tiktok.com/@atlas"]);
    for (const [why, over] of Object.entries({
      "not finished": { state: "doing" }, reopened: { state: "todo" }, skipped: { state: "skipped" }, "somebody's word": { by: "founder" },
      words: { proof: { kind: "text", value: channel } }, "a file": { proof: { kind: "file", value: channel } }, "no proof": { proof: undefined },
    })) {
      await put("r1", "p2", "yt", { profile: step(channel, over) });
      assert.deepEqual(f.service.provenProfiles("p2"), ["https://www.tiktok.com/@atlas"], why);
    }
    await put("r1", "p2", "yt", { profile: step(channel) }, { status: "removed" });
    await put("r2", "p2", "ck", { d: step("https://www.tiktok.com/@atlas") });
    assert.deepEqual(f.service.provenProfiles("p2"), [], "a run that was removed, and a playbook that is not about an account");
  } finally { await f.end(); }
});
