// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";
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
  const views = page.getByRole("navigation", { name: "Vues" }).getByRole("button");
  const menu = page.getByRole("menu", { name: "Vues" });
  await expect(views).toHaveAccessibleName(/^Vues: Accueil/);
  for (const [label, title] of [["Projets", "Projets"], ["Tâches", "Tâches"], ["Accueil", "Accueil"]]) {
    await views.click();
    await menu.getByRole("menuitem", { name: label }).click();
    await expect(menu).toBeHidden();
    await expect(views).toHaveAccessibleName(new RegExp(`^Vues: ${label}`));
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
  await expect(page.getByRole("navigation", { name: "Vues" }).getByRole("button")).toHaveAccessibleName(/^Vues: Projets/);
});


test.describe("the side panel of a conversation replaces the header buttons", () => {
  const openThread = async (page) => {
    await seedDemo(page, { theme: "noyau", lang: "fr", tourSeen: true });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await expect(page.locator(".ny-sub-prs")).toBeVisible();
  };

  test("a non-technical profile still reaches the changes and the terminal", async ({ page }) => {
    await openThread(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:persona", { detail: "builder" })));
    const more = page.locator(".ny-tmenu-trigger");
    await more.click();
    // The tiles meant for the phone stay there.
    await expect(page.locator(".ny-tmenu-tile").filter({ visible: true })).toHaveText(["Terminal", "Fichiers", /^4?Changements$/]);
    await page.getByRole("button", { name: "Changements de l'agent" }).click();
    await expect(page.getByRole("dialog").filter({ has: page.getByRole("tab") })).toBeVisible();
    await page.keyboard.press("Escape");
    await more.click();
    await page.getByRole("button", { name: "Afficher le terminal" }).click();
    await expect(page.locator(".terminal-page.conversation-mode")).toHaveCount(0);
  });

  test("the guided tour finds the terminal and the files with the panel open or closed", async ({ page }) => {
    await openThread(page);
    const anchor = (name) => page.locator(`[data-tour="${name}"]`).filter({ visible: true });
    for (const isOpen of [true, false]) {
      if (!isOpen) await page.getByRole("button", { name: "Masquer le panneau latéral" }).click();
      for (const name of ["view-toggle", "files", "projects"]) await expect(anchor(name), `${name}, panel ${isOpen ? "open" : "closed"}`).toHaveCount(1);
    }
  });
});
