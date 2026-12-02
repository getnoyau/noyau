// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); }); });

test("bureau : une section par page, adresse et recherche", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=settings");
  const nav = page.getByRole("navigation", { name: "Sections des réglages" });
  await expect(nav.getByRole("button", { name: "Général", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#reglages-general")).toBeVisible();
  await expect(page.locator("#reglages-machine")).toBeHidden();
  await nav.getByRole("button", { name: "Machine" }).click();
  await expect(page.locator("#reglages-machine")).toBeVisible();
  await expect(page.locator("#reglages-general")).toBeHidden();
  await expect(page).toHaveURL(/section=machine/);

  const search = page.getByRole("combobox", { name: "Rechercher dans les réglages" });
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("quota antigravity");
  const results = page.getByRole("listbox", { name: "Résultats" });
  await expect(results.getByRole("option").first()).toContainText("Renouvellement des quotas Antigravity");
  await search.press("Enter");
  await expect(search).toHaveValue("");
  await expect(page.locator("#reglages-notifications")).toBeVisible();
  await expect(nav.getByRole("button", { name: "Notifications" })).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("switch", { name: "Alerte de renouvellement pour Antigravity" })).toBeInViewport();

  await search.fill("zzzz introuvable");
  await expect(page.getByText("Aucun réglage ne correspond.")).toBeVisible();
});

test("bureau : un interrupteur enregistre et l'annonce", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?view=settings&section=notifications");
  const sound = page.getByRole("switch", { name: "Sons de notification" });
  const before = await sound.getAttribute("aria-checked");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  await expect(page.getByRole("status").filter({ hasText: "Enregistré" })).toBeVisible();
});

test("téléphone : liste des sections puis sous-page avec retour", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=settings");
  const list = page.getByRole("navigation", { name: "Sections des réglages" });
  await expect(list.locator('.ny-m-settings-row[data-section="apparence"]')).toBeVisible();
  await list.locator('.ny-m-settings-row[data-section="apparence"]').click();
  await expect(page.locator("#reglages-apparence")).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Thème" })).toBeVisible();
  await page.getByRole("button", { name: "Retour aux réglages" }).click();
  await expect(list.locator('.ny-m-settings-row[data-section="machine"]')).toBeVisible();
  await page.getByRole("combobox", { name: "Rechercher dans les réglages" }).fill("veille nocturne");
  await page.getByRole("option").first().click();
  await expect(page.locator("#reglages-machine")).toBeVisible();
});

test("bureau : la palette Ctrl+K ouvre une section des réglages", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  const openSection = async (query, name) => {
    await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
    await palette.getByRole("textbox").fill(query);
    await palette.getByRole("option", { name }).click();
    await expect(palette).toBeHidden();
  };
  const nav = page.getByRole("navigation", { name: "Sections des réglages" });
  await openSection("automat", "Automatisations");
  await expect(page.locator("#reglages-automations")).toBeVisible();
  await expect(nav.getByRole("button", { name: "Automatisations" })).toHaveAttribute("aria-current", "true");
  // Réglages déjà ouverts : la palette change de section sans recharger la page.
  await openSection("notif", "Notifications");
  await expect(page.locator("#reglages-notifications")).toBeVisible();
  await expect(page).toHaveURL(/section=notifications/);
});
