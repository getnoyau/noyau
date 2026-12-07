// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, devices } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { THEMES, expectAdvancedFolded, expectConnectPage, prepare, shots, watchSavedToast } from "./helpers/noyau-connect.mjs";

// Phone, WebKit: the Settings card opens the Noyau Connect page.
test.use({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, browserName: "webkit", serviceWorkers: "block", locale: "fr-FR" });
for (const theme of THEMES) test(`the Settings card opens the Noyau Connect page (${theme})`, async ({ page }) => {
  test.setTimeout(90_000);
  await prepare(page, theme);
  await page.goto("/?demo=1");
  await page.locator('.ny-pill-bar [data-tab="space"]').click();
  await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
  const toasts = await watchSavedToast(page);
  // The card first renders as a skeleton div with the same class: click the real button.
  await page.locator("button.ny-m-connect").click();
  const scope = '.ny-m-settings-page[data-section="connect"]';
  await expect(page.locator(scope)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(scope).locator("h1, h2").first()).toHaveText("Noyau Connect");
  await expectConnectPage(page, scope, 40);
  // Opening the page saves nothing: no « Enregistré » toast.
  expect(await toasts()).toBe(0);
  if (shots) await page.screenshot({ path: `${shots}/apres-390-${theme === "noyau" ? "sombre" : "clair"}.png` });
  await page.locator(".nh-details summary").click();
  await expect(page.locator(".nh-facts")).toContainText("relay.getnoyau.com");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.goto("/?demo=1&view=admin&section=exterieur");
  const outside = '.ny-m-settings-page[data-section="exterieur"]';
  const card = await expectAdvancedFolded(page, outside, 40);
  if (shots) await waitForAnimations(page);
  if (shots) await page.screenshot({ path: `${shots}/apres-390-${theme === "noyau" ? "sombre" : "clair"}-exterieur.png` });
  await card.click();
  await expect(page.locator(scope)).toBeVisible();
  await expect(page.locator(`${scope} #noyau-home`).getByRole("button", { name: "Appairer avec le code" })).toBeInViewport({ ratio: 1 });
});
