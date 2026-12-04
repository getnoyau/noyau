// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { longPress } from "./helpers/touch.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Phone pill bar and Espace screen (mockups 03/04). MOBILE_NAV_CAPTURE=<folder> keeps the screenshots.
const dir = process.env.MOBILE_NAV_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function start(page, theme) {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-pill-bar")).toBeVisible();
}


for (const theme of ["noyau", "light"]) test.describe(`theme ${theme}`, () => {
  test("pill bar: Accueil, Agents, Espace, no overflow", async ({ page }) => {
    await start(page, theme);
    const bar = page.locator(".ny-pill-bar");
    await expect(bar.locator("button")).toHaveCount(3);
    await expect(bar.locator('[data-tab="home"]')).toHaveAttribute("aria-current", "page");
    await expect(bar.locator('[data-tab="threads"]')).toHaveAttribute("aria-label", /^Agents/);
    expect(await auditUi(page, { scope: ".ny-pill-bar", touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`03-barre-${theme}.png`, dir) });
  });

  test("Espace: tiles, search, open and pin", async ({ page }) => {
    await start(page, theme);
    await page.locator('.ny-pill-bar [data-tab="space"]').click();
    const space = page.locator(".ny-space");
    await expect(space).toBeVisible();
    await expect(page.locator('.ny-pill-bar [data-tab="space"]')).toHaveAttribute("aria-current", "page");
    for (const id of ["projects", "agents", "todos", "notes", "files", "scheduled", "shared", "quotas"]) await expect(space.locator(`[data-tile="${id}"]`)).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-space", touchMin: 44 })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (dir) await page.screenshot({ path: shotPath(`04-espace-${theme}.png`, dir) });

    // Search folds accents and keeps only matching tiles.
    await space.getByRole("textbox", { name: "Rechercher un module" }).fill("taches");
    await expect(space.locator(".ny-space-tile")).toHaveCount(1);
    await expect(space.locator('[data-tile="todos"]')).toBeVisible();
    await space.getByRole("button", { name: "Effacer la recherche" }).click();
    await expect(space.locator('[data-tile="notes"]')).toBeVisible();

    // Long press pins the tile between Agents and Espace, with an undo toast.
    await longPress(space.locator('[data-tile="notes"]'), { offsetX: 30 });
    const toast = page.locator(".ny-pin-toast");
    await expect(toast).toContainText("Notes épinglé dans la barre");
    await expect(page.locator(".ny-pill-bar button")).toHaveCount(4);
    await expect(page.locator('.ny-pill-bar [data-pin="notes"]')).toBeVisible();
    expect(await auditUi(page, { scope: ".ny-pill-bar", touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`03-epingle-${theme}.png`, dir) });
    await toast.getByRole("button", { name: "Annuler" }).click();
    await expect(page.locator(".ny-pill-bar button")).toHaveCount(3);

    // The pin survives a reload, and its pill opens the module.
    await longPress(space.locator('[data-tile="todos"]'), { offsetX: 30 });
    await page.reload();
    await page.locator('.ny-pill-bar [data-pin="todos"]').click();
    await expect(page.locator('.ny-pill-bar [data-pin="todos"]')).toHaveAttribute("aria-current", "page");
  });

  test("Espace: menu and settings", async ({ page }) => {
    await start(page, theme);
    await page.locator('.ny-pill-bar [data-tab="space"]').click();
    await page.locator(".ny-space").getByRole("button", { name: "Menu" }).click();
    const sheet = page.getByRole("dialog", { name: "Menu" });
    await expect(sheet.getByRole("button", { name: "Aide et prise en main" })).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: '[role="dialog"]' })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`04-menu-${theme}.png`, dir) });
    await page.keyboard.press("Escape");
    await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
    await expect(page.locator(".ny-space")).toHaveCount(0);
  });
});
