// SPDX-License-Identifier: AGPL-3.0-only
// A launched playbook run on a real isolated Noyau: the idle agent's conversation opens in the app, "Resume agent"
// messages it, a declined review keeps the founder in the run, and a step can be skipped then put back.
import fs from "node:fs/promises";
import { onPageError } from "./helpers/page-errors.mjs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

// The agent only records what it is told: it never works, so the run sees it idle.
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
const PLAYBOOK = "performance-audit";
let noyau;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: AGENT });
});
test.afterAll(async () => { await noyau?.stop(); });

const told = async () => fs.readFile(path.join(noyau.directory, "agent-input.log"), "utf8").catch(() => "");

// A project with the playbook answered and launched, and the run's agent submitting its report for review.
async function launchedRun(context, name, language) {
  const { project } = await noyau.api(context, "POST", "/api/projects", { name, rootPath: noyau.directory });
  const base = `/api/projects/${project.id}/playbooks`;
  const { run } = await noyau.api(context, "POST", base, { playbookId: PLAYBOOK });
  await noyau.api(context, "PATCH", `${base}/${run.id}`, { settings: { target: "web", fixes: "review" } });
  await noyau.api(context, "POST", `${base}/${run.id}/launch`, { founderLanguage: language });
  const launched = await noyau.api(context, "GET", `${base}/${run.id}`);
  const agentId = Object.values(launched.agentIds)[0];
  expect(agentId).toBeTruthy();
  // The agent's own tool, run as the agent would, against the isolated data.
  await exec(process.execPath, [path.resolve("scripts/noyau-playbook.mjs"), "review", "--run", run.id, "--step", "report", "--title", "Performance report", "--text", "LCP 4.1 s on the home page."], {
    cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId },
  }).catch((error) => { throw new Error(`review submit failed: ${error.stderr || error.message}`); });
  return { project, runId: run.id, agentId };
}

const VIEWS = [
  { tag: "desktop", width: 1280, height: 860, phone: false, lang: "en", t: { resume: "Resume agent", conversation: "Conversation", skip: "Skip", undo: "Undo", decline: "Decline", declined: "Declined: Performance report", nudged: "pick the run back up", skipped: "Skipped: Baseline" } },
  { tag: "phone", width: 390, height: 844, phone: true, lang: "fr", t: { resume: "Relancer l'agent", conversation: "Conversation", skip: "Je n'en veux pas", undo: "Annuler", decline: "Refuser", declined: "Refusé : Performance report", nudged: "relancé", skipped: "Étape retirée" } },
];

for (const view of VIEWS) {
  test(`playbook run ${view.tag} ${view.lang}: resume, skip and undo, decline in place, open the agent's conversation`, async ({ browser }) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });
    await noyau.login(context);
    await context.addInitScript((lang) => { localStorage.setItem("noyau:lang", lang); }, view.lang);
    const { project, runId, agentId } = await launchedRun(context, `Shop ${view.tag}`, view.lang);
    const page = await context.newPage();
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.goto(`${noyau.url}/?view=playbooks&run=${runId}&project=${project.id}`);
    const run = page.locator(".pb-run");
    await expect(run.locator(".pb-run-head h2")).toBeVisible({ timeout: 30_000 });

    // 2. The idle agent: "Resume agent" on its card; the agent gets the message, the founder sees it went.
    const card = page.getByTestId("playbook-run-browser");
    await expect(card).toHaveAttribute("data-phase", "idle", { timeout: 30_000 });
    await expect(card.getByTestId("playbook-agent-nudge")).toHaveText(view.t.resume);
    await expect(card.getByTestId("playbook-agent-open")).toHaveText(view.t.conversation);
    // One place for the two buttons: the agent's card. The banner only says who acts next.
    await expect(page.getByTestId("playbook-banner-nudge")).toHaveCount(0);
    await expect(page.getByTestId("playbook-banner-open")).toHaveCount(0);
    await card.getByTestId("playbook-agent-nudge").click();
    await expect(page.getByTestId("playbook-run-notice")).toContainText(view.t.nudged);
    await expect.poll(told, { timeout: 15_000 }).toContain("The founder asks you to continue this run");
    expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);

    // 4. An optional step: skipped (the agent is told), then put back; its answer can be changed from the run.
    const step = run.locator('.pb-step[data-step="baseline"]');
    await step.getByTestId("playbook-step-skip").click();
    await expect(step).toHaveClass(/\bskipped\b/);
    await expect(page.getByTestId("playbook-run-notice")).toContainText(view.t.skipped);
    await expect.poll(told, { timeout: 15_000 }).toMatch(/skipped the step ".+" \(baseline\)/);
    await expect(run.locator('.pb-step[data-step="server"]').getByTestId("playbook-step-skip")).toHaveCount(0);
    await step.getByTestId("playbook-step-undo").click();
    await expect(step).not.toHaveClass(/\bskipped\b/);
    await expect.poll(told, { timeout: 15_000 }).toMatch(/put the step ".+" \(baseline\) of run .+ back/);
    await step.getByTestId("playbook-step-answer").click();
    await expect(run.locator(".pb-quiz")).toBeVisible();
    await run.locator(".pb-quiz footer button.ghost").nth(1).click();
    await expect(run.locator(".pb-quiz")).toHaveCount(0);

    // 3. The agent's report: declined from the review, the founder lands back in the run with the outcome.
    const report = run.locator('.pb-step[data-step="report"]');
    await expect(report.locator("button.primary")).toBeVisible({ timeout: 20_000 });
    await report.locator("button.primary").click();
    const detail = page.locator(".pb-rv-detail");
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: view.t.decline }).click();
    await expect(run.locator(".pb-run-head h2")).toBeVisible();
    await expect(page.getByTestId("playbook-run-notice")).toContainText(view.t.declined);
    await expect(page.locator(".pb-rv")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);

    // 1. "Conversation" opens that agent's conversation inside the app, not Home.
    await page.getByTestId("playbook-agent-open").click();
    await expect(run).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`session=${agentId}`));
    await expect(page.locator(".terminal-toolbar, .agent-chat-toggle").first()).toBeVisible({ timeout: 20_000 });
    expect(errors).toEqual([]);
    await context.close();
  });
}
