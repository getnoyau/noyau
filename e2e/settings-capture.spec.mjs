// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Settings screenshots in demo mode: SETTINGS_CAPTURE=<dossier> [SETTINGS_CAPTURE_TAG=apres] npx playwright test settings-capture
const dir = process.env.SETTINGS_CAPTURE;
const tag = process.env.SETTINGS_CAPTURE_TAG || "apres";
test.skip(!dir, "captures only on demand");
test.use({ serviceWorkers: "block", locale: "fr-FR" });

for (const theme of ["noyau", "light"]) for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`settings ${theme} ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedDemo(page, { theme });
    await page.goto("/?view=settings");
    await expect(page.locator(".settings-page")).toBeVisible();
    await waitForAnimations(page);
    const name = `reglages-${tag}-${theme === "noyau" ? "sombre" : "clair"}-${width}`;
    await page.screenshot({ path: `${dir}/${name}.png` });
    await page.screenshot({ path: `${dir}/${name}-long.png`, fullPage: true });
    if (width >= 760) {
      for (const [section, label] of [["apparence", "Apparence"], ["moteurs", "Comptes et moteurs"], ["machine", "Machine"]]) {
        await page.getByRole("navigation", { name: "Sections des réglages" }).getByRole("button", { name: label }).click();
        await waitForAnimations(page);
        await page.screenshot({ path: `${dir}/${name}-${section}.png` });
      }
      await page.getByRole("combobox", { name: "Rechercher dans les réglages" }).fill("quota");
      await waitForAnimations(page);
      await page.screenshot({ path: `${dir}/${name}-recherche.png` });
    } else {
      await page.locator('.ny-m-settings-row[data-section="notifications"]').click();
      await waitForAnimations(page);
      await page.screenshot({ path: `${dir}/${name}-notifications.png` });
    }
  });
}
