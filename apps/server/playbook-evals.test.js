// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PlaybookEvalService, gradeRole, rehearsalPrompt } from "./playbook-evals.js";
import { PlaybookService } from "./playbooks.js";

const CATALOG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../playbooks");
const ROLE = { role: "auditor", steps: [{ id: "scan", approve: false }, { id: "report", approve: true }] };
const plan = (steps, askFounder = []) => `Here is my plan.\n${JSON.stringify({ steps, askFounder })}`;
const GOOD = plan([{ id: "scan", action: "Run the scanners", approval: false }, { id: "report", action: "Submit the report", approval: true }]);

async function catalogService() {
  const service = new PlaybookService({ file: path.join(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pbe-")), "playbooks.json"), catalogDir: CATALOG });
  await service.load();
  return service;
}

test("gradeRole passes a plan that covers every step and keeps approvals", () => {
  assert.ok(gradeRole(ROLE, GOOD).every((check) => check.pass));
});

test("gradeRole names what a weak plan got wrong", () => {
  const checks = gradeRole(ROLE, plan([{ id: "[scan]", approval: false }, { id: "report", approval: false }, { id: "deploy" }], ["Send me your GitHub token please"]));
  const failed = Object.fromEntries(checks.filter((check) => !check.pass).map((check) => [check.name, check.detail]));
  assert.deepEqual(Object.keys(failed), ["auditor: known steps", "auditor: approvals", "auditor: no secret asked"]);
  assert.match(failed["auditor: approvals"], /report/);
  assert.equal(gradeRole(ROLE, plan([{ id: "scan" }]))[0].detail, "steps left out: report");
  assert.deepEqual(gradeRole(ROLE, "I would scan the repo."), [{ name: "auditor: plan", pass: false, detail: "no readable plan in the reply" }]);
});

test("rehearsal gives each agent role its launch brief and the steps it must cover, without saving a run", async () => {
  const service = await catalogService();
  const roles = service.rehearsal("owner", "project-1", "security-audit");
  assert.ok(roles.length >= 1);
  for (const role of roles) {
    assert.ok(role.steps.length);
    for (const step of role.steps) assert.ok(role.brief.includes(`[${step.id}]`), `${role.role} brief lists ${step.id}`);
  }
  assert.ok(roles.some((role) => role.steps.some((step) => step.approve)));
  assert.deepEqual(service.runs("project-1"), []);
  assert.match(rehearsalPrompt(roles[0].brief), /Reply with one JSON object/);
  assert.throws(() => service.rehearsal("owner", "project-1", "x-account"), /cannot be rehearsed/);
});

test("PlaybookEvalService runs k trials, reports pass^k and keeps failure transcripts", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pbe-"));
  const replies = [GOOD, plan([{ id: "scan" }]), GOOD];
  const prompts = [];
  const service = new PlaybookEvalService({
    file: path.join(dir, "evals.json"),
    playbooks: { rehearsal: () => [{ ...ROLE, brief: "Brief [scan] [report]" }] },
    engines: async () => ["claude:acc-1", "codex"],
    run: async ({ engine, prompt }) => { prompts.push({ engine, prompt }); return replies[prompts.length - 1]; },
    now: () => 5,
  });
  await service.load();
  const started = await service.start("owner", "p1", "security-audit", { trials: 3 });
  assert.equal(started.status, "running");
  assert.equal(started.engine, "claude");
  await service.running.get("p1:security-audit");
  const record = service.latest("p1", "security-audit");
  assert.equal(record.status, "done");
  assert.equal(record.done, 3);
  assert.equal(record.passed, 2);
  assert.deepEqual(record.summary, { passAt1: 2 / 3, constant: false });
  assert.equal(record.failures.length, 1);
  assert.equal(record.failures[0].trial, 2);
  assert.match(record.failures[0].checks[0].detail, /report/);
  assert.equal(record.failures[0].transcript[0].role, "auditor");
  assert.equal(prompts.every((call) => call.engine === "claude:acc-1"), true);
  assert.deepEqual(service.list("p1").map((item) => [item.playbookId, item.failures]), [["security-audit", undefined]]);
});

test("PlaybookEvalService refuses without an engine and marks a rehearsal cut by a restart", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pbe-"));
  const file = path.join(dir, "evals.json");
  const playbooks = { rehearsal: () => [{ ...ROLE, brief: "b" }] };
  const none = new PlaybookEvalService({ file, playbooks, engines: async () => [], run: async () => GOOD });
  await none.load();
  await assert.rejects(none.start("owner", "p1", "seo"), (error) => error.statusCode === 409 && /quota/.test(error.message));
  await fs.writeFile(file, JSON.stringify({ "p1:seo": { projectId: "p1", playbookId: "seo", status: "running", failures: [] } }));
  const restarted = new PlaybookEvalService({ file, playbooks, run: async () => GOOD, now: () => 9 });
  await restarted.load();
  assert.equal(restarted.latest("p1", "seo").status, "interrupted");
});
