// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// The Playbooks view opens on the project the founder works on: the one last picked, else the one with a run in progress.
test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 860 }, locale: "fr-FR" });

for (const theme of ["noyau", "light"]) {
  test(`Playbooks keeps the picked project and opens on the one with a run in progress (${theme})`, async ({ page }) => {
    await page.addInitScript((theme) => {
      localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
    }, theme);
    await page.goto("/?demo=1&view=playbooks");
    await page.waitForFunction(() => window.__noyauMounted, null, { timeout: 30_000 });
    await expect(page.locator(".pb-card:not(.pb-skeleton)").first()).toBeVisible();
    const picker = page.locator(".pb-head-actions .pb-project-button");
    // Each project shows with its logo, in the button and in the list.
    await expect(picker.locator(".agent-icon")).toBeVisible();
    await picker.click();
    const options = page.locator(".pb-project-list [role=option]");
    expect(await options.count()).toBeGreaterThan(1);
    await expect(options.first().locator(".agent-icon")).toBeVisible();
    expect(await auditUi(page, { scope: ".pb-project-list" })).toEqual([]);
    const second = (await options.nth(1).locator(".pb-project-name").innerText()).trim();

    // A run started in the second project.
    await options.nth(1).click();
    await expect(page.locator(".pb-project-list")).toHaveCount(0);
    await expect(picker).toContainText(second);
    await page.locator(".pb-card:not(.pb-skeleton)").first().click();
    await page.locator(".pb-apply button.primary").click();
    await expect(page.locator(".pb-quiz-card, .pb-run").first()).toBeVisible();

    const nav = page.locator(".ny-sidebar");
    const reopen = async () => {
      await nav.locator('[data-nav-id="dashboard"]').first().click();
      await nav.locator('[data-nav-id="playbooks"]').first().click();
      await expect(picker).toBeVisible();
    };
    // Picked by hand: remembered.
    await reopen();
    await expect(picker).toContainText(second);
    // Nothing remembered: the project with the run in progress wins over the first one.
    await page.evaluate(() => localStorage.removeItem("noyau:playbooks-project"));
    await reopen();
    await expect(picker).toContainText(second);
    expect(await auditUi(page, { scope: ".pb-view" })).toEqual([]);
  });
}
