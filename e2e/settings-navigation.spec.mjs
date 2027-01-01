// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => {
  await seedStorage(page, { demo: true });
});

test("desktop: one section per page, address and search", async ({ page }) => {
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

test("phone: section list then sub-page with back", async ({ page }) => {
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

