// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Demo: the Partages page shows what one receives and shares, never an empty page.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", PHONE_VIEWPORT]]) {
  test(`demo: shares filled, ${label}`, async ({ page }) => {
    await seedStorage(page, { demo: true });
    await page.setViewportSize(viewport);
    await page.goto("/?demo=1&view=shared");
    await expect(page.getByText("Courses", { exact: true })).toBeVisible();
    await expect(page.getByText("Voyage à Lisbonne")).toBeVisible();
    await page.screenshot({ path: shotPath(`demo-shares-${label}-avec.png`) });
    await page.getByRole("tab", { name: /Par moi|Partagés par moi/ }).click();
    await expect(page.getByText("Plan de lancement Atlas")).toBeVisible();
    await page.screenshot({ path: shotPath(`demo-shares-${label}-par.png`) });
    expect(await auditUi(page, { scope: ".nysw" })).toEqual([]);
  });
}
