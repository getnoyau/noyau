// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { THEMES, expectAdvancedFolded, expectConnectPage, prepare, shots, watchSavedToast } from "./helpers/noyau-connect.mjs";

// Desktop: « Accès depuis l'extérieur » leads with Noyau Connect and opens its page.
test.use({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block", locale: "fr-FR" });
for (const theme of THEMES) test(`Accès depuis l'extérieur leads to the Noyau Connect page (${theme})`, async ({ page }) => {
  test.setTimeout(90_000);
  await prepare(page, theme);
  await page.goto("/?demo=1&view=admin&section=exterieur");
  const card = await expectAdvancedFolded(page, "#reglages-exterieur", 36);
  if (shots) await waitForAnimations(page);
  if (shots) await page.screenshot({ path: `${shots}/apres-1280-${theme === "noyau" ? "sombre" : "clair"}-exterieur.png` });
  const toasts = await watchSavedToast(page);
  await card.click();
  await expect(page.locator("#reglages-connect")).toBeVisible();
  await expect(page.locator(".ny-settings-toc button.active")).toHaveText("Noyau Connect");
  await expectConnectPage(page, "#reglages-connect", 36);
  // Opening the page saves nothing: no « Enregistré » toast.
  expect(await toasts()).toBe(0);
  if (shots) await page.screenshot({ path: `${shots}/apres-1280-${theme === "noyau" ? "sombre" : "clair"}.png` });
});
