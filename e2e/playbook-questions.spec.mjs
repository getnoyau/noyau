// SPDX-License-Identifier: AGPL-3.0-only
// A run agent's question on a real isolated Noyau: noyau-playbook ask --wait shows a "Your turn" card with one button per option,
// the answer reaches the waiting CLI and the agent's conversation, and it can be taken back while the agent has not acted.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const exec = promisify(execFile);
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

// The agent only records what it is told.
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";
let noyau;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  const base = Number(process.env.PW_PORT) || 0;
  noyau = await startIsolatedNoyau({ claudeScript: AGENT, ports: base ? [base + 1, base + 2] : null });
});
test.afterAll(async () => { await noyau?.stop(); });

const told = async () => fs.readFile(path.join(noyau.directory, "agent-input.log"), "utf8").catch(() => "");

async function launchedRun(context, name, language) {
  const { project } = await noyau.api(context, "POST", "/api/projects", { name, rootPath: noyau.directory });
  const base = `/api/projects/${project.id}/playbooks`;
  const { run } = await noyau.api(context, "POST", base, { playbookId: "performance-audit" });
  await noyau.api(context, "PATCH", `${base}/${run.id}`, { settings: { target: "web", fixes: "review" } });
  await noyau.api(context, "POST", `${base}/${run.id}/launch`, { founderLanguage: language });
  const agentId = Object.values((await noyau.api(context, "GET", `${base}/${run.id}`)).agentIds)[0];
  expect(agentId).toBeTruthy();
  return { project, runId: run.id, agentId };
}

// The agent's own tool, as the agent runs it.
const playbookCli = (agentId, args) => exec(process.execPath, [path.resolve("scripts/noyau-playbook.mjs"), ...args], {
  cwd: noyau.directory, env: { ...process.env, NOYAU_DATA_DIR: noyau.directory, NOYAU_API_URL: noyau.url, NOYAU_SESSION_ID: agentId },
});

const VIEWS = [
  { tag: "desktop", width: 1280, height: 860, phone: false, lang: "en", options: ["Web", "Mobile"], t: { turn: "Your turn", answer: "Your answer: Web", own: "Answer in my own words", back: "Take back" } },
  { tag: "phone", width: 390, height: 844, phone: true, lang: "fr", options: ["Oui", "Non"], t: { turn: "C'est à toi", answer: "Ta réponse : Oui", own: "Répondre autrement", back: "Revenir dessus" } },
];

for (const view of VIEWS) {
  test(`playbook question ${view.tag} ${view.lang}: card, answer to the waiting agent, take back, own words`, async ({ browser }) => {
    test.setTimeout(150_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: view.width, height: view.height }, isMobile: view.phone, hasTouch: view.phone });
    await noyau.login(context);
    await context.addInitScript((lang) => { localStorage.setItem("noyau:lang", lang); }, view.lang);
    const { project, runId, agentId } = await launchedRun(context, `Questions ${view.tag}`, view.lang);
    // The new agent reaches sessions.json a moment after launch: its tool works from then on.
    await expect.poll(() => playbookCli(agentId, ["status", runId]).then(() => true, () => false), { timeout: 15_000 }).toBe(true);
    const question = `Audit the ${view.tag} site first?`;
    // Phone: no --options, so the founder's language gives Oui / Non.
    const waiting = playbookCli(agentId, ["ask", "--run", runId, "--step", "baseline", "--question", question, ...(view.lang === "en" ? ["--options", view.options.join(",")] : []), "--wait", "--timeout", "2"]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${noyau.url}/?view=playbooks&run=${runId}&project=${project.id}`);
    const run = page.locator(".pb-run");
    const card = run.getByTestId("playbook-question");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText(view.t.turn);
    await expect(card).toContainText(question);
    await expect(card.getByTestId("playbook-question-option")).toHaveText(view.options);
    await expect(page.getByTestId("playbook-your-turn")).toContainText(question);
    await expect(run.locator('.pb-step[data-step="baseline"]').getByTestId("playbook-step-question")).toContainText(question);
    await expect(run.locator(".pb-tabs .pb-tab-badge").first()).toHaveText(/[1-9]/);
    expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);

    // One tap answers: the waiting CLI prints it and the agent's conversation hears it.
    await card.getByTestId("playbook-question-option").first().click();
    const { stdout } = await waiting;
    expect(stdout).toContain(`answered: ${view.options[0]}`);
    await expect.poll(told, { timeout: 15_000 }).toContain(`[Noyau] The founder answered '${view.options[0]}' to: ${question}`);
    await expect(card).toContainText(view.t.answer);
    await expect(page.getByTestId("playbook-your-turn")).toHaveCount(0);

    // Taken back before the agent acts: the agent is told, the buttons come back; then an answer in the founder's own words.
    await card.getByTestId("playbook-question-undo").click();
    await expect.poll(told, { timeout: 15_000 }).toContain("took back their answer");
    await expect(card.getByTestId("playbook-question-option")).toHaveCount(2);
    await card.getByTestId("playbook-question-write").click();
    await card.locator("textarea").fill("Both, mobile first");
    expect(await auditUi(page, { scope: ".pb-run" })).toEqual([]);
    await card.locator('button[type="submit"]').click();
    await expect(card).toContainText("Both, mobile first");
    await expect.poll(told, { timeout: 15_000 }).toContain(`[Noyau] The founder answered 'Both, mobile first' to: ${question}`);

    // Once the agent moves on, the answer stays.
    await playbookCli(agentId, ["step", runId, "baseline", "doing"]);
    await page.reload();
    await expect(run.getByTestId("playbook-question")).toHaveCount(0);
    await expect(run.locator('.pb-step[data-step="baseline"]').getByTestId("playbook-step-question")).toContainText("Both, mobile first");
    expect(errors).toEqual([]);
    await context.close();
  });
}
