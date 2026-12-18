// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// The tour must stay closed for this long after a reload.
const TOUR_NO_REOPEN_WINDOW_MS = 1500;

// Native app without a server (App Review reviewer case): « Essayer la démo » opens the app on fake data, then we leave it.
test.use({ serviceWorkers: "block", ...PHONE });
test("native app with no server opens the demo and can leave it", async ({ page }) => {
  const errors = []; onPageError(page, (error) => { if (!/plugin is not implemented on ios/.test(error.message)) errors.push(error.message); }); // plugins without a web version: present on the device
  await page.addInitScript(() => { window.CapacitorCustomPlatform = { name: "ios", plugins: {} }; });
  // Origin « localhost » like the embedded UI (capacitor://localhost): no server inferred from the address.
  await page.goto(test.info().project.use.baseURL.replace("127.0.0.1", "localhost") + "/");
  await expect(page.getByRole("heading", { name: "Connecter votre serveur Noyau" })).toBeVisible();
  await page.getByRole("button", { name: /Essayer la démo/ }).click();
  await expect(page.locator(".content")).toBeVisible();
  const bar = page.getByRole("note", { name: "Mode démo" }); await expect(bar).toContainText("Données fictives");
  await expect(page.locator(".content").getByText("Atlas").first()).toBeVisible();
  // Guided tour launched once, not again on reload.
  const tour = page.locator(".demo-tour"); await expect(tour).toBeVisible();
  expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
  await expect(bar).toBeHidden();
  if (process.env.NATIVE_DEMO_SHOT) await page.screenshot({ path: process.env.NATIVE_DEMO_SHOT.replace(/\.png$/, "-tour.png") });
  await tour.locator(".x").click(); await expect(tour).toHaveCount(0);
  // The tour ends in a thread (band hidden): back to the home.
  const home = async () => { await expect(page.locator(".content")).toBeVisible(); if (!(await bar.isVisible())) await page.getByRole("button", { name: "Retour" }).first().click(); await expect(bar).toBeVisible(); };
  await home();
  await page.reload(); await home(); await page.waitForTimeout(TOUR_NO_REOPEN_WINDOW_MS); await expect(tour).toHaveCount(0);
  expect(await auditUi(page, { scope: ".native-demo-bar" })).toEqual([]);
  if (process.env.NATIVE_DEMO_SHOT) await page.screenshot({ path: process.env.NATIVE_DEMO_SHOT });
  await bar.getByRole("button", { name: "Quitter la démo" }).click();
  await expect(page.getByRole("heading", { name: "Connecter votre serveur Noyau" })).toBeVisible();
  expect(errors).toEqual([]);
});
