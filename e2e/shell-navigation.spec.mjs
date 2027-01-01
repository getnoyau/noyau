// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { mockApi } from "./helpers/shell-fixtures.mjs";

// Desktop navigation: sidebar, page header, useful Ctrl+K palette at rest, Settings in sections.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedStorage(page);
  await mockApi(page);
});

test("the sidebar leads to the views and marks the current page", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Vues" });
  await expect(nav.getByRole("button", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  for (const [label, title] of [["Projets", "Projets"], ["Tâches", "Tâches"], ["Accueil", "Accueil"]]) {
    await nav.getByRole("button", { name: label }).click();
    await expect(nav.getByRole("button", { name: label })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".ny-page-head h1")).toHaveText(title);
  }
  await page.locator(".ny-foot-settings:not(.ny-foot-admin)").click();
  await expect(page.locator(".settings-page")).toBeVisible();
  await expect(page.locator(".ny-foot-settings:not(.ny-foot-admin)")).toHaveAttribute("aria-current", "page");
});

test("the Ctrl+K palette offers actions at rest and opens a view", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  // The shortcut subscribes after the first render: retry until it opens.
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await expect(palette.getByRole("heading", { name: "Aller à" })).toBeVisible();
  expect(await palette.getByRole("option").count()).toBeGreaterThan(3);
  await palette.getByRole("textbox", { name: "Rechercher" }).fill("Projets");
  await palette.getByRole("option", { name: /Projets/ }).first().click();
  await expect(palette).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Vues" }).getByRole("button", { name: "Projets" })).toHaveAttribute("aria-current", "page");
});

