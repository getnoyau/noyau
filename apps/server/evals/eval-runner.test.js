// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatReport, loadSuite, modelGrade, runSuite, summarize, trialCount } from "./eval-runner.js";
import { FEATURES, autocloseFeature, gradeWith, reviewFeature, triageFeature } from "./features.js";

const EVALS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../evals");
const CASES_PER_SET = 30;

test("runSuite tries every case k times and summarize gives pass@1 and pass^k", async () => {
  const outcomes = { steady: [true, true, true], flaky: [true, false, true], broken: [false, false, false] };
  const cases = Object.keys(outcomes).map((id) => ({ id }));
  const seen = [];
  const results = await runSuite({
    cases, trials: 3, concurrency: 2,
    attempt: (item, index) => outcomes[item.id][index],
    grade: (_item, output) => [{ name: "ok", pass: output }],
    onTrial: ({ caseId, index }) => seen.push(`${caseId}#${index}`),
  });
  assert.equal(seen.length, 9);
  const summary = summarize(results);
  assert.equal(summary.cases, 3);
  assert.equal(summary.trials, 3);
  assert.equal(summary.passAt1, 5 / 9);
  assert.equal(summary.passHatK, 1 / 3);
  assert.deepEqual(summary.flaky, ["flaky"]);
  assert.deepEqual(summary.failing, ["broken"]);
  const report = formatReport("demo", results);
  assert.match(report, /pass@1 55\.6%\s+pass\^3 33\.3%/);
  assert.match(report, /✓✗✓ {2}flaky {2}— ok: failed/);
});

test("a throwing subject fails its trial without stopping the suite", async () => {
  const results = await runSuite({
    cases: [{ id: "a" }, { id: "b" }], trials: 1,
    attempt: (item) => { if (item.id === "a") throw new Error("engine timed out"); return "fine"; },
    grade: () => [{ name: "ok", pass: true }],
  });
  assert.equal(results[0].trials[0].pass, false);
  assert.equal(results[0].trials[0].checks[0].detail, "engine timed out");
  assert.equal(results[1].trials[0].pass, true);
});

test("a check left ungraded does not fail the trial, an empty grade does", async () => {
  const results = await runSuite({
    cases: [{ id: "graded" }, { id: "empty" }], trials: 1,
    attempt: () => null,
    grade: (item) => (item.id === "graded" ? [{ name: "code", pass: true }, { name: "model", pass: null }] : []),
  });
  assert.equal(results[0].trials[0].pass, true);
  assert.equal(results[1].trials[0].pass, false);
});

test("trialCount defaults to 3 and stays between 1 and 10", () => {
  assert.equal(trialCount(undefined), 3);
  assert.equal(trialCount("5"), 5);
  assert.equal(trialCount("0"), 3);
  assert.equal(trialCount("99"), 10);
});

test("modelGrade reads the grader's JSON verdict and fails on an unreadable reply", async () => {
  const pass = await modelGrade({ rubric: "r", input: "i", output: { a: 1 }, run: async () => "Sure.\n{\"pass\":true,\"reason\":\"clear\"}" });
  assert.deepEqual(pass, { name: "model", pass: true, detail: "clear" });
  const vague = await modelGrade({ rubric: "r", input: "i", output: "o", run: async () => "looks good" });
  assert.equal(vague.pass, false);
});

test("loadSuite resolves contexts and diff files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-eval-"));
  await fs.mkdir(path.join(dir, "diffs"));
  await fs.writeFile(path.join(dir, "diffs", "one.diff"), "+++ b/a.js\n+x\n");
  await fs.writeFile(path.join(dir, "cases.json"), JSON.stringify({ contexts: { base: { tasks: [{ ref: "AAAA", text: "t" }] } }, cases: [{ id: "c", context: "base", diff: "diffs/one.diff" }] }));
  const suite = await loadSuite(dir);
  assert.deepEqual(suite.cases[0].tasks, [{ ref: "AAAA", text: "t" }]);
  assert.match(suite.cases[0].patch, /\+x/);
  await fs.writeFile(path.join(dir, "cases.json"), JSON.stringify({ cases: [{ id: "c", context: "missing" }] }));
  await assert.rejects(loadSuite(dir), /unknown context/);
  await fs.rm(dir, { recursive: true, force: true });
});

test("every eval set has 30 well-formed cases without personal data", async () => {
  const personal = /@[a-z0-9-]+\.[a-z]{2,}|\/home\/[a-z]|\/Users\/[a-z]|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b|\b(?:sk-|ghp_|github_pat_)/i;
  for (const name of Object.keys(FEATURES)) {
    const suite = await loadSuite(path.join(EVALS_DIR, name));
    assert.equal(suite.cases.length, CASES_PER_SET, name);
    assert.equal(new Set(suite.cases.map((item) => item.id)).size, CASES_PER_SET, `${name}: ids must be unique`);
    for (const item of suite.cases) {
      assert.ok(item.expect, `${name}/${item.id}: expect`);
      const text = JSON.stringify({ ...item, patch: undefined });
      assert.doesNotMatch(text, personal, `${name}/${item.id}: personal data`);
    }
  }
});

test("the eval sets balance positive and negative cases", async () => {
  const triage = await loadSuite(path.join(EVALS_DIR, "todo-triage"));
  assert.ok(triage.cases.filter((item) => !item.expect.follow).length >= 8);
  assert.ok(triage.cases.filter((item) => item.expect.duplicate).length >= 6);
  for (const item of triage.cases) for (const ref of [item.expect.duplicate].filter(Boolean)) assert.ok(item.tasks.some((task) => task.ref === ref), item.id);
  const autoclose = await loadSuite(path.join(EVALS_DIR, "task-autoclose"));
  assert.ok(autoclose.cases.filter((item) => !item.expect.done.length).length >= 8);
  for (const item of autoclose.cases) for (const id of item.expect.done) assert.ok(item.tasks.some((task) => task.id === id), item.id);
  const review = await loadSuite(path.join(EVALS_DIR, "task-review"));
  assert.equal(review.cases.filter((item) => item.expect.verdict === "changes").length, 15);
  for (const item of review.cases.filter((entry) => entry.expect.verdict === "changes")) {
    for (const file of item.expect.files) assert.ok(item.patch.includes(`+++ b/${file}`) || item.patch.includes(`--- a/${file}`), `${item.id}: ${file}`);
  }
});

test("triage subject runs the production triage and its duplicate pass", async () => {
  const replies = { "new": "{\"type\":\"bug\",\"titre\":\"Fix the spinner\",\"doublon\":null,\"priorite\":\"high\",\"dossier\":null}", "dup": "{\"type\":\"evolution\",\"titre\":\"x\",\"doublon\":\"AB12\",\"priorite\":\"low\",\"dossier\":null}" };
  const localLlm = (key) => ({ chat: async () => replies[key] });
  const tasks = [{ ref: "AB12", text: "Optimise SEO and GEO" }];
  const created = await triageFeature.attempt({ prompt: "le logo charge a l'infini", tasks }, { localLlm: localLlm("new") });
  assert.deepEqual(created, { follow: true, type: "bug", title: "Fix the spinner", duplicate: null });
  const duplicate = await triageFeature.attempt({ prompt: "fais le seo stp", tasks }, { localLlm: localLlm("dup") });
  assert.equal(duplicate.duplicate, "AB12");
  const ignored = await triageFeature.attempt({ prompt: "git status", tasks }, { localLlm: localLlm("new") });
  assert.equal(ignored.follow, false);
});

test("triage grader checks follow, duplicate and type", () => {
  const item = { expect: { follow: true, duplicate: null, type: "bug" } };
  assert.ok(triageFeature.grade(item, { follow: true, duplicate: null, type: "bug" }).every((check) => check.pass));
  const wrongDuplicate = triageFeature.grade(item, { follow: true, duplicate: "9CE8", type: "bug" });
  assert.equal(wrongDuplicate.find((check) => check.name === "duplicate").pass, false);
  assert.equal(triageFeature.grade({ expect: { follow: false } }, { follow: true })[0].pass, false);
  assert.equal(triageFeature.grade({ expect: { follow: true, duplicate: "AB12", type: "bug" } }, { follow: true, duplicate: "AB12", type: "evolution" }).length, 2);
});

test("autoclose grader separates a false close from a missed delivery", () => {
  const item = { expect: { done: ["t1"] } };
  assert.ok(autocloseFeature.grade(item, { done: ["t1"] }).every((check) => check.pass));
  const [falseClose, delivered] = autocloseFeature.grade(item, { done: ["t1", "t2"] });
  assert.equal(falseClose.pass, false);
  assert.equal(delivered.pass, true);
  assert.equal(autocloseFeature.grade(item, { done: [] })[1].pass, false);
});

test("review subject parses the engine reply and the grader wants a located blocking finding", async () => {
  const patch = "diff --git a/apps/server/a.js b/apps/server/a.js\n--- a/apps/server/a.js\n+++ b/apps/server/a.js\n@@ -1 +1 @@\n-safe()\n+unsafe()\n";
  let prompt = "";
  const reviewer = { run: async (input) => { prompt = input.prompt; return "{\"verdict\":\"changes\",\"summary\":\"s\",\"findings\":[{\"file\":\"apps/server/a.js\",\"line\":1,\"severity\":\"major\",\"message\":\"m\"}]}"; } };
  const item = { id: "r", task: "Simplify", patch, expect: { verdict: "changes", files: ["apps/server/a.js"] } };
  const output = await reviewFeature.attempt(item, { reviewer, engine: "claude" });
  assert.match(prompt, /```diff/);
  assert.ok(reviewFeature.grade(item, output).every((check) => check.pass));
  const elsewhere = { ...output, findings: [{ ...output.findings[0], file: "other.js" }] };
  assert.equal(reviewFeature.grade(item, elsewhere)[1].pass, false);
  assert.equal(reviewFeature.grade({ expect: { verdict: "approve" } }, output)[0].pass, false);
});

test("gradeWith adds the model check only with a grader, a rubric and passing code checks", async () => {
  const item = { id: "r", rubric: "names the bug", patch: "p", expect: { verdict: "changes", files: ["a.js"] } };
  const output = { verdict: "changes", findings: [{ file: "a.js", severity: "blocker", message: "m" }] };
  assert.equal((await gradeWith(reviewFeature, item, output)).length, 2);
  const graded = await gradeWith(reviewFeature, item, output, { grade: async () => "{\"pass\":false,\"reason\":\"wrong bug\"}" });
  assert.deepEqual(graded.at(-1), { name: "model", pass: false, detail: "wrong bug" });
  const failing = await gradeWith(reviewFeature, item, { verdict: "approve", findings: [] }, { grade: async () => { throw new Error("not called"); } });
  assert.equal(failing.length, 1);
});
