// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// App native sans serveur (cas du relecteur App Review) : « Essayer la démo » ouvre l'app sur des données fictives, puis on en sort.
test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test("native app with no server opens the demo and can leave it", async ({ page }) => {
  const errors = []; page.on("pageerror", (error) => { if (!/plugin is not implemented on ios/.test(error.message)) errors.push(error.message); }); // plugins sans version web : présents sur l'appareil
  await page.addInitScript(() => { window.CapacitorCustomPlatform = { name: "ios", plugins: {} }; });
  // Origine « localhost » comme l'interface embarquée (capacitor://localhost) : aucun serveur déduit de l'adresse.
  await page.goto(test.info().project.use.baseURL.replace("127.0.0.1", "localhost") + "/");
  await expect(page.getByRole("heading", { name: "Connecter votre serveur Noyau" })).toBeVisible();
  await page.getByRole("button", { name: /Essayer la démo/ }).click();
  await expect(page.locator(".content")).toBeVisible();
  const bar = page.getByRole("note", { name: "Mode démo" }); await expect(bar).toContainText("Données fictives");
  await expect(page.locator(".content").getByText("Atlas").first()).toBeVisible();
  // Visite guidée lancée une fois, puis plus au rechargement.
  const tour = page.locator(".demo-tour"); await expect(tour).toBeVisible();
  expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
  await expect(bar).toBeHidden();
  if (process.env.NATIVE_DEMO_SHOT) await page.screenshot({ path: process.env.NATIVE_DEMO_SHOT.replace(/\.png$/, "-tour.png") });
  await tour.locator(".x").click(); await expect(tour).toHaveCount(0);
  // La visite finit dans un fil (bande masquée) : retour à l'accueil.
  const home = async () => { await expect(page.locator(".content")).toBeVisible(); if (!(await bar.isVisible())) await page.getByRole("button", { name: "Retour" }).first().click(); await expect(bar).toBeVisible(); };
  await home();
  await page.reload(); await home(); await page.waitForTimeout(1500); await expect(tour).toHaveCount(0);
  expect(await auditUi(page, { scope: ".native-demo-bar" })).toEqual([]);
  if (process.env.NATIVE_DEMO_SHOT) await page.screenshot({ path: process.env.NATIVE_DEMO_SHOT });
  await bar.getByRole("button", { name: "Quitter la démo" }).click();
  await expect(page.getByRole("heading", { name: "Connecter votre serveur Noyau" })).toBeVisible();
  expect(errors).toEqual([]);
});
