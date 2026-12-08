// SPDX-License-Identifier: AGPL-3.0-only
// "Manage skills" on a real isolated server and a real agent, along the founder's phone path:
// Agents list > agent > "•••" > Manage skills. Leaving the thread used to bring the Agents list back over the skills page.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

const SHOTS = process.env.NOYAU_SHOTS_DIR;
const AGENT = "Release agent";
let noyau;
test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  await noyau.createSession(context, AGENT);
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, width) {
  const phone = width < 760;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone });
  await noyau.login(context);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/`);
  return { context, page };
}

async function expectAgentSkills(page) {
  const skills = page.locator(".skills-page");
  await expect(skills).toBeVisible({ timeout: 15_000 });
  await expect(skills).toContainText(AGENT);
}

test("phone 390 px: Agents list > agent > ••• > Manage skills, then back", async ({ browser }) => {
  const { context, page } = await open(browser, 390);
  await page.getByRole("button", { name: /^Agents/ }).tap({ timeout: 30_000 });
  await page.locator(".ny-m-thread", { hasText: AGENT }).tap();
  await page.getByRole("button", { name: "Actions du fil", exact: true }).tap({ timeout: 30_000 });
  await page.getByRole("button", { name: "Gérer les skills", exact: true }).tap();
  await expectAgentSkills(page);
  await expect(page.locator(".ny-m-thread")).toHaveCount(0);
  await expect(page.locator(".terminal-toolbar")).toHaveCount(0);
  // Still there once every effect has run: nothing puts the thread or the list back over it.
  await page.waitForTimeout(1000);
  await expectAgentSkills(page);
  expect(await auditUi(page, { scope: ".skills-page", touchMin: 36 })).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/manage-skills-real-390.png` });
  await page.getByRole("button", { name: /^Retour/ }).first().tap();
  await expect(page.locator(".skills-page")).toHaveCount(0);
  await expect(page.locator(".ny-m-thread", { hasText: AGENT })).toBeVisible();
  await context.close();
});

test("phone 390 px: agent opened by address > ••• > Manage skills", async ({ browser }) => {
  const { context, page } = await open(browser, 390);
  const { sessions } = await noyau.api(context, "GET", "/api/sessions");
  const id = sessions.find((session) => session.name === AGENT).id;
  await page.goto(`${noyau.url}/?session=${id}`);
  await page.getByRole("button", { name: "Actions du fil", exact: true }).tap({ timeout: 30_000 });
  await page.getByRole("button", { name: "Gérer les skills", exact: true }).tap();
  await expectAgentSkills(page);
  await page.waitForTimeout(1000);
  await expectAgentSkills(page);
  await context.close();
});

test("desktop 1280 px: agent row menu > Manage skills", async ({ browser }) => {
  const { context, page } = await open(browser, 1280);
  const row = page.locator(".ny-thread-row", { hasText: AGENT }).first();
  await row.hover({ timeout: 30_000 });
  await page.getByRole("button", { name: `Actions du fil ${AGENT}`, exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Gérer les skills", exact: true }).click();
  await expectAgentSkills(page);
  expect(await auditUi(page, { scope: ".skills-page", touchMin: 28 })).toEqual([]);
  await context.close();
});
