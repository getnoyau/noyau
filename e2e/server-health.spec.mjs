// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { newContextFor } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedDemo } from "./helpers/storage.mjs";

// Administration overview: "Santé du serveur" card (loop, memory, writes, paused background tasks).
test.use({ serviceWorkers: "block", locale: "fr-FR" });

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`server health, ${width} px, ${theme} theme`, async ({ browser }) => {
    const phone = width < 600;
    const context = await newContextFor(browser, width);
    const page = await context.newPage();
    await seedDemo(page, { theme });
    await page.goto("/?demo=1&view=admin");
    const admin = page.locator(".ny-admin");
    if (phone) await admin.getByRole("button", { name: /Vue d'ensemble/ }).first().click();
    const card = admin.locator(".nyadm-health");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Santé du serveur");
    await expect(card.locator(".nyp-card-head .nyadm-badge")).toHaveText("1 tâche en échec");
    await expect(card).toContainText("38.4 ms");
    const triage = card.locator(".nyadm-health-tasks li", { hasText: "Tri des tâches" });
    await expect(triage).toContainText("3 échecs de suite");
    await expect(triage).toContainText("Le moteur local ne répond pas.");
    await expect(triage).toContainText(/nouvel essai dans \d+ min/);
    await expect(card.locator(".nyadm-health-tasks li", { hasText: "Sauvegarde des mémoires" })).toContainText("Aucun échec récent");
    expect(await auditUi(page, { scope: ".nyadm-health" })).toEqual([]);
    await card.screenshot({ path: shotPath(`server-health-${width}-${theme}.png`) });
    await context.close();
  });
}
