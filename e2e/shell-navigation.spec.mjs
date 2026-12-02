// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi } from "./shell-fixtures.mjs";

// Navigation de bureau : barre latérale, en-tête de page, palette Ctrl+K utile au repos, Réglages en sections.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  await mockApi(page);
});

test("la barre latérale mène aux vues et marque la page courante", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Vues" });
  await expect(nav.getByRole("button", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  for (const [label, title] of [["Projets", "Projets"], ["Tâches", "Tâches"], ["Accueil", "Accueil"]]) {
    await nav.getByRole("button", { name: label }).click();
    await expect(nav.getByRole("button", { name: label })).toHaveAttribute("aria-current", "page");
    if (label !== "Accueil") await expect(page.locator(".ny-topbar-title h2")).toContainText(title);
  }
  await page.locator(".ny-foot-settings:not(.ny-foot-admin)").click();
  await expect(page.locator(".settings-page")).toBeVisible();
  await expect(page.locator(".ny-foot-settings:not(.ny-foot-admin)")).toHaveAttribute("aria-current", "page");
});

test("la palette Ctrl+K propose des actions au repos et ouvre une vue", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".content")).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  // Le raccourci s'abonne après le premier rendu : on réessaie jusqu'à ouverture.
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await expect(palette.getByRole("heading", { name: "Aller à" })).toBeVisible();
  expect(await palette.getByRole("option").count()).toBeGreaterThan(3);
  await palette.getByRole("textbox", { name: "Rechercher" }).fill("Projets");
  await palette.getByRole("option", { name: /Projets/ }).first().click();
  await expect(palette).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Vues" }).getByRole("button", { name: "Projets" })).toHaveAttribute("aria-current", "page");
});

test("le sommaire des Réglages suit les sections", async ({ page }) => {
  await page.goto("/?view=settings");
  const toc = page.getByRole("navigation", { name: "Sections des réglages" });
  await expect(toc).toBeVisible();
  await expect(toc.getByRole("button", { name: "Général" })).toHaveAttribute("aria-current", "true");
  await toc.getByRole("button", { name: "Machine" }).click();
  await expect(toc.getByRole("button", { name: "Machine" })).toHaveAttribute("aria-current", "true");
  await expect(page.locator("#reglages-machine")).toBeInViewport();
});

test("la liste de choix des Réglages se pilote au clavier", async ({ page }) => {
  await page.goto("/?view=settings");
  const trigger = page.getByRole("button", { name: "Confirmations" });
  await expect(trigger).toHaveText("Demander");
  // Images en retard, comme sous charge : les touches tapées aussitôt doivent aller à la liste, pas au bouton.
  await page.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (callback) => setTimeout(() => raf(callback), 200); });
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  const list = page.getByRole("listbox", { name: "Confirmations" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { name: "Demander" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(trigger).toHaveText("Sans confirmation");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
});

test("le pied de la barre latérale tient sur une ligne, Administration comprise", async ({ page }) => {
  await page.goto("/");
  const row = page.locator(".ny-foot-row");
  await expect(row.locator(".ny-foot-admin")).toBeVisible();
  const tops = await row.evaluate((el) => [...el.children].filter((c) => c.getBoundingClientRect().width).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)));
  expect(new Set(tops).size, `centres verticaux : ${tops}`).toBe(1);
});
