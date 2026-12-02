// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 375, height: 812 } });

test("phone settings: grouped list, section sub-page, back button and browser back", async ({ page }) => {
  await page.goto("/e2e/settings-phone.html");
  await expect(page.locator(".ny-m-settings-group h3")).toHaveText(["Compte", "Système"]);
  await expect(page.locator(".ny-m-settings-row")).toHaveCount(3);
  await page.getByRole("button", { name: /Notifications/ }).click();
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(page.getByTestId("contenu")).toHaveText("Contenu notifications");
  await expect(page.locator(".ny-m-settings-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Retour aux réglages" }).click();
  await expect(page.locator(".ny-m-settings-row")).toHaveCount(3);
  await page.getByRole("button", { name: /Machine/ }).click();
  await expect(page.getByTestId("contenu")).toHaveText("Contenu machine");
  await page.goBack();
  await expect(page.locator(".ny-m-settings-row")).toHaveCount(3);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
