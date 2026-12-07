// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Phone settings (mockup 07). MOBILE_NAV_CAPTURE=<folder> keeps the screenshots.
const dir = process.env.MOBILE_NAV_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openSettings(page, theme) {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, theme);
  await page.goto("/?demo=1");
  await page.locator('.ny-pill-bar [data-tab="space"]').click();
  await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
  await expect(page.locator(".ny-m-settings-list.compact")).toBeVisible();
}

for (const theme of ["noyau", "light"]) test.describe(`theme ${theme}`, () => {
  test("settings: header, profile, Noyau Connect, grouped rows, about", async ({ page }) => {
    await openSettings(page, theme);
    const list = page.locator(".ny-m-settings-list");
    await expect(page.locator(".ny-m-settings-top h1")).toHaveText("Réglages");
    await expect(list.locator(".ny-m-profile-row").first()).toContainText("Profil principal");
    await expect(list.getByRole("button", { name: "Ajouter un profil" })).toBeVisible();
    await expect(list.locator(".ny-m-connect")).toContainText("Activer");
    await expect(list.locator(".ny-m-settings-row small")).toHaveCount(0);
    await expect(list.locator('[data-section="apparence"] .ny-m-settings-value')).toHaveText(theme === "light" ? "Clair" : "Sombre");
    await expect(list.locator('[data-section="apropos"] .ny-m-settings-value')).toHaveText(/^\d+\.\d+\.\d+/);
    await expect(list.locator(".ny-m-settings-footer")).toHaveText("Propulsé par Noyau");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-settings.phone" })).toEqual([]);
    for (const scope of [".ny-m-settings-top", ".ny-m-settings-list"]) expect(await auditUi(page, { scope, touchMin: 44 })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (dir) await page.screenshot({ path: shotPath(`07-reglages-${theme}.png`, dir) });

    // Info opens About; back returns to the list. A row opens its page, the account row opens My account.
    await page.getByRole("button", { name: "À propos" }).first().click();
    await expect(page.locator('.ny-m-settings-page[data-section="apropos"]')).toBeVisible();
    await expect(page.locator(".ny-m-settings-page")).toContainText("Propulsé par Noyau");
    await page.evaluate(() => history.back());
    await expect(list).toBeVisible();
    await list.locator(".ny-m-profile-row").first().click();
    await expect(page.locator('.ny-m-settings-page[data-section="compte"]')).toBeVisible();
    await page.evaluate(() => history.back());
    await expect(list).toBeVisible();
  });
});

test("settings: the cross closes and returns to Espace; Activer leads to Noyau Connect", async ({ page }) => {
  await openSettings(page, "noyau");
  await page.getByRole("button", { name: "Fermer les réglages" }).click();
  await expect(page.locator(".ny-space")).toBeVisible();
  await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
  // The card first renders as a skeleton div with the same class: click the real button.
  await page.locator("button.ny-m-connect").click();
  await expect(page.locator('.ny-m-settings-page[data-section="connect"]')).toBeVisible();
});
