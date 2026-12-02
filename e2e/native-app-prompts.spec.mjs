// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr")); });

const open = async (page, query, { width = 390, theme = "noyau" } = {}) => {
  await page.setViewportSize({ width, height: 844 });
  await page.goto(`/e2e/native-app-prompts.html?${query}`);
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
};

test("rating dialog asks the store once, then stops", async ({ page }) => {
  await open(page, "mode=rating");
  const dialog = page.getByRole("dialog", { name: "Noter Noyau" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("l'App Store");
  await dialog.getByRole("button", { name: "Noter Noyau" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.__calls)).toEqual(["review"]);
  expect(await page.evaluate(() => window.__rating.done)).toBe("rate");
});

test("later and never close the dialog without opening the store", async ({ page }) => {
  for (const [label, done] of [["Plus tard", undefined], ["Ne plus demander", "never"]]) {
    await open(page, "mode=rating&platform=android");
    const dialog = page.getByRole("dialog", { name: "Noter Noyau" });
    await expect(dialog).toContainText("Google Play");
    await dialog.getByRole("button", { name: label }).click();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => window.__calls)).toEqual([]);
    expect(await page.evaluate(() => window.__rating.done)).toBe(done);
  }
});

test("an app too old for the server says so before anything else", async ({ page }) => {
  await open(page, "mode=app");
  const banner = page.getByRole("status", { name: "Mettez l'application à jour" });
  await expect(banner).toContainText("0.280.0");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await banner.getByRole("button", { name: "Mettre à jour" }).click();
  expect(await page.evaluate(() => window.__calls)).toEqual(["install"]);
});

test("an old server asks for an update on the computer", async ({ page }) => {
  await open(page, "mode=server");
  const banner = page.getByRole("status", { name: "Mettez Noyau à jour sur votre ordinateur" });
  await expect(banner).toContainText("Administration > Mise à jour");
  await banner.getByRole("button", { name: "Compris" }).click();
  await expect(banner).toBeHidden();
});

test("a store update can be installed or put off", async ({ page }) => {
  await open(page, "mode=update");
  const banner = page.getByRole("status", { name: "Nouvelle version de l'application" });
  await expect(banner).toContainText("0.268.0");
  await banner.getByRole("button", { name: "Plus tard" }).click();
  await expect(banner).toBeHidden();
  await open(page, "mode=update&store=0");
  await expect(page.getByRole("status", { name: "Nouvelle version de l'application" })).toHaveCount(0);
});

test("a server UI too new for this binary keeps the current one and offers the store", async ({ page }) => {
  await open(page, "mode=live-ui");
  const banner = page.getByRole("status", { name: "Mettez l'application à jour" });
  await expect(banner).toContainText("0.290.0");
  await expect(banner).toContainText("Vous gardez l'interface actuelle");
  await banner.getByRole("button", { name: "Mettre à jour" }).click();
  expect(await page.evaluate(() => window.__calls)).toEqual(["install"]);
  await banner.getByRole("button", { name: "Plus tard" }).click();
  await expect(banner).toBeHidden();
});

test("settings show the version, a store check and a rating entry", async ({ page }) => {
  await open(page, "mode=settings", { width: 1280 });
  await expect(page.getByText("Application Noyau 0.267.4")).toBeVisible();
  await page.getByRole("button", { name: "Rechercher" }).click();
  await expect(page.getByText("Noyau 0.268.0 est disponible sur l'App Store.")).toBeVisible();
  await page.getByRole("button", { name: "Noter", exact: true }).click();
  expect(await page.evaluate(() => window.__calls)).toEqual(["review-page"]);
});

for (const theme of ["noyau", "light"]) for (const width of [390, 1280]) test(`prompts audit, ${theme}, ${width}px`, async ({ page }) => {
  await open(page, "mode=rating", { width, theme });
  await expect(page.locator(".native-rating")).toBeVisible();
  expect(await auditUi(page, { scope: ".native-rating" })).toEqual([]);
  for (const mode of ["app", "update", "live-ui"]) {
    await open(page, `mode=${mode}`, { width, theme });
    await expect(page.locator(".native-app-banner")).toBeVisible();
    expect(await auditUi(page, { scope: ".native-app-banner" })).toEqual([]);
  }
  await open(page, "mode=settings", { width, theme });
  expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
});
