// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Administration (demo): separate page, section navigation, search, « Mon compte » without management of other accounts.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

const prepare = (page, theme = "noyau") => page.addInitScript((value) => {
  localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
  localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
}, theme);

// Nothing written in technical English or raw error code.
const RAW = /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Failed to fetch|NetworkError|Unexpected token|undefined|\[object Object\]/;

test("desktop: overview, sections, search, modules by role", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^Administration( ·|$)/ }).first().click();
  const admin = page.locator(".ny-admin");
  await expect(admin.locator(".ny-settings-title")).toHaveText("Administration");
  await expect(page).toHaveURL(/view=admin/);

  const overview = admin.locator("#reglages-apercu");
  await expect(overview.locator(".nyadm-tile")).toHaveCount(5);
  await expect(overview.locator(".nyadm-tile", { hasText: "Santé" })).toContainText("En marche");
  await expect(overview.locator(".nyadm-tile", { hasText: "Comptes" })).toContainText("1 à valider");
  await expect(overview.locator(".nyadm-tile", { hasText: "Disque" })).toContainText("80 %");
  await expect(overview.locator(".nyadm-tile", { hasText: "Mises à jour" })).toContainText("Claude Code 2.4.3");
  await expect(overview.locator(".nyadm-quotas li")).not.toHaveCount(0);

  // A tile opens its section.
  await overview.locator(".nyadm-tile", { hasText: "Comptes" }).click();
  const accounts = admin.locator("#reglages-comptes");
  await expect(accounts).toBeVisible();
  await expect(accounts.locator(".nyadm-user")).toHaveCount(5); // Alex, Sam, Lou, Noa (sandbox), Orbit

  // Grouped side navigation.
  const nav = admin.getByRole("navigation", { name: "Sections de l'administration" });
  for (const name of ["Vue d'ensemble", "Comptes", "Sécurité", "Journal", "Moteurs", "Ollama", "Passerelle de modèles", "Plugins et modules", "Accès depuis l'extérieur", "Stockage et sauvegardes"]) {
    await expect(nav.getByRole("button", { name, exact: true })).toBeVisible();
  }

  await nav.getByRole("button", { name: "Sécurité", exact: true }).click();
  const security = admin.locator("#reglages-securite");
  await expect(security.locator(".nyadm-attempts li")).toHaveCount(4);
  await expect(security).toContainText("trop d'essais");
  await security.getByRole("switch", { name: "Échecs seulement" }).click();
  await expect(security.locator(".nyadm-attempts li")).toHaveCount(6);

  await nav.getByRole("button", { name: "Plugins et modules", exact: true }).click();
  const modules = admin.locator("#reglages-modules");
  const notes = modules.locator("[data-module=notes]");
  await expect(notes.getByRole("button", { name: "Qui voit Notes" })).toHaveText(/Administrateurs seulement/);
  await notes.getByRole("button", { name: "Qui voit Notes" }).click();
  await page.getByRole("option", { name: "Tout le monde" }).click();
  await expect(notes.getByRole("button", { name: "Qui voit Notes" })).toHaveText(/Tout le monde/);
  const todos = modules.getByRole("switch", { name: "Activer Tâches" });
  await todos.click();
  await expect(todos).toHaveAttribute("aria-checked", "false");
  await expect(modules.locator("[data-module=todos]").getByRole("button", { name: "Qui voit Tâches" })).toBeDisabled();

  // Search in the administration.
  await admin.getByRole("combobox", { name: "Rechercher dans l'administration" }).fill("sauvegarde");
  await admin.locator(".ny-settings-results [role=option]").first().click();
  await expect(admin.locator("#reglages-stockage")).toBeVisible();
  await expect(admin.locator("#reglages-stockage")).toContainText("tar czf");

  await expect(admin).not.toContainText(RAW);
});

test("Réglages: « Mon compte » replaces the profiles, no more account switching or deletion", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await page.goto("/?demo=1&view=settings&section=compte");
  const account = page.locator("#reglages-compte");
  await expect(account).toBeVisible();
  await expect(account.getByLabel("Nom affiché")).toHaveValue("Alex");
  await expect(page.locator(".ny-settings")).not.toContainText(/Changer de profil|Supprimer Alex|Profils/);
  // The save bar only appears once something changed.
  await expect(account.getByRole("button", { name: "Enregistrer" })).toHaveCount(0);
  await account.getByLabel("Nom affiché").fill("Alex M");
  await expect(account.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  await account.getByRole("button", { name: "Gérer les comptes" }).click();
  await expect(page).toHaveURL(/view=admin/);
  await expect(page.locator("#reglages-comptes")).toBeVisible();
});

for (const [width, theme] of [[375, "light"], [390, "moving-castle"], [390, "noyau"]]) {
  test(`phone ${width} px, ${theme} theme: section list, sub-page, nothing overflows`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await prepare(page, theme);
    await page.goto("/?demo=1&view=admin");
    const admin = page.locator(".ny-admin");
    await expect(admin.getByRole("button", { name: /Sécurité/ }).first()).toBeVisible();
    await admin.getByRole("button", { name: /Vue d'ensemble/ }).first().click();
    await expect(admin.locator(".nyadm-tile").first()).toBeVisible();
    // The sub-page slides in from the right: measure once finite animations are over.
    const overflow = () => page.evaluate(async () => { await Promise.all(document.getAnimations().filter((item) => item.effect?.getComputedTiming().iterations !== Infinity).map((item) => item.finished.catch(() => {}))); return [...document.querySelectorAll(".ny-admin *")].filter((node) => node.getClientRects().length && node.getBoundingClientRect().right > window.innerWidth + 0.5 && !node.closest("pre, .xp-copy, .ny-settings-toc")).map((node) => node.className).slice(0, 5); });
    expect(await overflow()).toEqual([]);
    await page.getByRole("button", { name: "Retour à l'administration" }).click();
    await admin.getByRole("button", { name: /Sécurité/ }).first().click();
    await expect(admin.locator(".nyadm-attempts li").first()).toBeVisible();
    expect(await overflow()).toEqual([]);
    await expect(admin).not.toContainText(RAW);
    await context.close();
  });
}
