// SPDX-License-Identifier: AGPL-3.0-only
// What the first real YouTube run showed, on a real isolated Noyau, in French: an account that already exists asks no password,
// a project without a folder gets one in one step before launch, and a question leaves the screen when it no longer matters.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { onPageError } from "./helpers/page-errors.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
let noyau;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: AGENT });
});
test.afterAll(async () => { await noyau?.stop(); });

const playbookCli = (agentId, args) => exec(process.execPath, [path.resolve("scripts/noyau-playbook.mjs"), ...args], {
  cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId },
});

for (const view of [{ tag: "desktop", width: 1280, height: 860, phone: false }, { tag: "phone", width: 390, height: 844, phone: true }]) {
  const open = async (browser) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });
    await noyau.login(context);
    await context.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); });
    const page = await context.newPage();
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    // The handle check asks YouTube itself: no real network here.
    await page.route("**/playbooks/form/youtube-channel/handles*", (route) => route.fulfill({ json: { handles: [] } }));
    const audit = async (scope, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/first-run-${name}-${view.tag}.png`, fullPage: true }); expect(await auditUi(page, { scope }), name).toEqual([]); };
    return { context, page, errors, audit };
  };

  test(`existing account and missing folder, ${view.tag}`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { context, page, errors, audit } = await open(browser);
    const folder = path.join(noyau.directory, `brand-${view.tag}`);
    await fs.mkdir(folder, { recursive: true });
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: `Marque ${view.tag}` });
    expect(project.rootPath).toBeFalsy();
    // An agent of the project works in that folder: it is what the run proposes.
    await noyau.api(context, "POST", "/api/sessions", { name: `Studio ${view.tag}`, assistant: "claude", cwd: folder, projectId: project.id });

    await page.goto(`${noyau.url}/?view=playbooks&project=${project.id}`);
    await page.locator(".pb-card:not(.pb-skeleton)").filter({ hasText: "Chaîne YouTube de la marque" }).click();
    const form = page.locator("form.pb-account");
    await form.locator("#pb-account-project").selectOption(project.id);
    await expect(form.locator("#pb-account-brand")).not.toHaveValue("");
    await form.locator("#pb-account-email").fill("equipe@example.com");
    await expect(form.locator("#pb-account-password")).toBeVisible();
    await form.locator("#pb-account-account").selectOption("existing");
    await expect(form.locator("#pb-account-password")).toHaveCount(0);
    await expect(form.locator(".pb-account-preview")).toContainText("Mot de passe conservé ailleurs");
    await audit(".pb-view", "form");
    await form.locator("button[type=submit]").click();

    const run = page.locator(".pb-run");
    const prompt = run.getByTestId("playbook-folder");
    await expect(prompt).toContainText("Ce projet n’a pas de dossier");
    await expect(prompt.getByTestId("playbook-folder-path")).toHaveValue(folder);
    await expect(run.getByTestId("playbook-launch")).toBeDisabled();
    await expect(run.getByTestId("playbook-launch")).toHaveAttribute("title", "Choisis d’abord le dossier du projet.");
    await audit(".pb-run", "folder");

    await prompt.getByTestId("playbook-folder-use").click();
    await expect(prompt).toHaveCount(0);
    const { runs } = await noyau.api(context, "GET", `/api/projects/${project.id}/playbooks`);
    expect(runs[0].folder.path).toBe(folder);
    expect(runs[0].steps.find((step) => step.id === "credentials").state).toBe("skipped");
    await audit(".pb-run", "folder-set");
    expect(errors).toEqual([]);
    await context.close();
  });

  test(`a question leaves the screen when it no longer matters, ${view.tag}`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { context, page, errors, audit } = await open(browser);
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: `Questions retirées ${view.tag}`, rootPath: noyau.directory });
    const base = `/api/projects/${project.id}/playbooks`;
    const { run: made } = await noyau.api(context, "POST", base, { playbookId: "performance-audit" });
    await noyau.api(context, "PATCH", `${base}/${made.id}`, { settings: { target: "web", fixes: "review" } });
    await noyau.api(context, "POST", `${base}/${made.id}/launch`, { founderLanguage: "fr" });
    const agentId = Object.values((await noyau.api(context, "GET", `${base}/${made.id}`)).agentIds)[0];
    await expect.poll(() => playbookCli(agentId, ["status", made.id]).then(() => true, () => false), { timeout: 15_000 }).toBe(true);
    const ask = async (question, ...more) => (await playbookCli(agentId, ["ask", "--run", made.id, "--question", question, ...more])).stdout.split(" · ")[0];
    const first = await ask("Auditer la page d’accueil ?", "--option", "Oui, tout", "--option", "Non");
    await ask("Commencer par le mobile ?", "--step", "baseline");

    await page.goto(`${noyau.url}/?view=playbooks&run=${made.id}&project=${project.id}`);
    const run = page.locator(".pb-run");
    const cards = run.getByTestId("playbook-question");
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    // A comma stays inside its choice.
    await expect(cards.filter({ hasText: "page d’accueil" }).getByTestId("playbook-question-option")).toHaveText(["Oui, tout", "Non"]);
    await audit(".pb-run", "questions");

    expect((await playbookCli(agentId, ["withdraw", made.id, first])).stdout).toContain("withdrawn");
    await expect(cards).toHaveCount(1, { timeout: 30_000 });
    await noyau.api(context, "POST", `${base}/${made.id}/steps/baseline`, { state: "skipped" });
    await page.reload();
    await expect(run.locator('.pb-step[data-step="baseline"]')).toBeVisible({ timeout: 30_000 });
    await expect(cards).toHaveCount(0);
    await audit(".pb-run", "questions-gone");
    expect(errors).toEqual([]);
    await context.close();
  });
}
