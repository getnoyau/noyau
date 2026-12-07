// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Task cards tied to work (key, type, agent, branch, PR, idle flag, « Semble terminée » proposal) and the task rules panel.
// ?demo=heavy: the first Atlas tasks carry those fields (apps/web/src/demo/demo-mode.js).
test.use({ serviceWorkers: "block" });

const open = async (browser, { width, theme, lang }) => {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "heavy");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, { theme, lang });
  await page.goto("/?demo=heavy&view=todos");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  await page.locator(".task-proposal").first().waitFor();
  await waitForAnimations(page);
  return { context, page };
};

// Same 22 px pills as the *N reference (40 px touch area via ::before on the phone, see todo-phone.spec.mjs).
const IGNORE = [".todo-ref-pill", ".todo-unread-pill", ".todo-comments-trigger"];

for (const item of [{ width: 1280, theme: "noyau", lang: "fr" }, { width: 1280, theme: "light", lang: "en" }, { width: 390, theme: "noyau", lang: "fr" }, { width: 390, theme: "light", lang: "en" }]) {
  test(`task links audit ${item.width} px, ${item.theme}, ${item.lang}`, async ({ browser }, info) => {
    const { context, page } = await open(browser, item);
    const touchMin = item.width < 760 ? 40 : 24;
    const card = page.locator(".todo-board-card").filter({ has: page.locator(".task-proposal") }).first();
    await expect(card.locator(".task-key-pill")).toHaveText("ATL-1");
    // Board cards show git through the strip (branch, PR, CI), not the link pills.
    await expect(card.locator(".task-git-branch")).toBeVisible();
    await expect(card.locator(".task-git-pr")).toHaveText("#128");
    await expect(page.locator(".task-stale-pill").first()).toBeVisible();
    expect(await auditUi(page, { scope: ".todos-page", touchMin, ignore: IGNORE })).toEqual([]);
    await card.screenshot({ path: info.outputPath("card.png") });

    // Atlas is a Git repository in Kanban mode: a one-time Tickets suggestion, dismissed for good.
    const suggest = page.locator(".task-ticket-suggest");
    await expect(suggest).toContainText("ATL-1");
    await page.screenshot({ path: info.outputPath("suggest.png") });

    // Rules panel: opened from the command menu, inside the screen.
    if (await page.locator(".todo-command-more > summary").isVisible()) await page.locator(".todo-command-more > summary").click();
    await page.locator(".todo-command-btn").filter({ hasText: item.lang === "en" ? "Settings" : "Réglages" }).click();
    const panel = page.locator(".task-settings");
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(item.width);
    await expect(page.locator(".todo-command-more[open]")).toHaveCount(0);
    // Task source: no Jira site yet, so the connect form shows in the project section.
    await expect(panel.locator("form.task-jira input[type=password]")).toBeVisible();
    expect(await auditUi(page, { scope: ".task-settings", touchMin })).toEqual([]);
    await page.screenshot({ path: info.outputPath("rules.png") });

    // Validating the proposal closes the task: the bar goes away.
    await panel.locator(".task-settings-close").click();
    await expect(panel).toHaveCount(0);
    await expect(suggest).toBeVisible();
    await suggest.getByRole("button", { name: item.lang === "en" ? "No thanks" : "Non merci" }).click();
    await expect(suggest).toHaveCount(0);
    await card.locator(".task-proposal .primary").click();
    await expect(page.locator(".task-proposal")).toHaveCount(0);
    await context.close();
  });
}
