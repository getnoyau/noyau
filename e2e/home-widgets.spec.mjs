// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Accueil : météo, capteurs du PC et ressources se règlent par profil (Réglages > Accueil) ; un administrateur peut en masquer pour tous.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); }); });

const home = (page) => page.getByRole("navigation").getByRole("button", { name: "Accueil", exact: true }).first();

test("bureau : chaque widget se coupe depuis Réglages, l'administrateur peut le masquer pour tous", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo=1");
  const hero = page.locator(".dashboard-desktop-details .hero-title");
  await expect(hero.locator(".weather-inline")).toBeVisible();
  await expect(hero.locator(".hardware-inline")).toBeVisible();
  await expect(page.locator(".dashboard-desktop-details .resources-panel")).toBeVisible();

  await page.goto("/?demo=1&view=settings&section=accueil");
  const section = page.locator("#reglages-accueil");
  await expect(section).toBeVisible();
  for (const name of ["Météo", "Ressources"]) {
    const toggle = section.getByRole("switch", { name: `Afficher : ${name}` });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  }
  // Administrateur : les capteurs disparaissent pour tous, l'interrupteur personnel se grise avec la raison.
  const forAll = section.locator(".home-widgets-admin").getByRole("checkbox", { name: "Capteurs du PC" });
  await forAll.click();
  await expect(forAll).not.toBeChecked();
  const sensors = section.getByRole("switch", { name: "Afficher : Capteurs du PC" });
  await expect(sensors).toBeDisabled();
  await expect(sensors).toHaveAttribute("aria-checked", "false");
  await expect(section.locator("[data-widget=sensors]")).toContainText("Masqué pour tous les profils par un administrateur.");

  await home(page).click();
  await expect(hero).toBeVisible();
  await expect(hero.locator(".weather-inline")).toHaveCount(0);
  await expect(hero.locator(".hardware-inline")).toHaveCount(0);
  await expect(page.locator(".resources-panel")).toHaveCount(0);
});

for (const width of [375, 390]) {
  test(`téléphone ${width} px : section Système réduite aux contrôles quand les capteurs et la météo sont coupés`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); });
    await page.goto("/?demo=1&view=settings&section=accueil");
    for (const name of ["Météo", "Capteurs du PC", "Ressources"]) {
      const toggle = page.getByRole("switch", { name: `Afficher : ${name}` });
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    }
    await page.evaluate(() => { history.pushState({}, "", "/?demo=1"); window.dispatchEvent(new PopStateEvent("popstate")); });
    const dashboard = page.locator(".mobile-dashboard");
    if (!(await dashboard.isVisible())) await page.getByRole("button", { name: "Accueil", exact: true }).first().click();
    await expect(dashboard).toBeVisible();
    await expect(dashboard.locator(".mobile-home-system")).toHaveCount(0);
    await expect(dashboard.getByRole("heading", { name: "Machine" })).toBeVisible();
    await expect(dashboard.getByRole("button", { name: "Veille éco" })).toBeVisible();
    await expect(dashboard.locator(".mobile-home-extra summary")).toContainText("Archives des agents");
    const overflow = await dashboard.evaluate((el) => [...el.querySelectorAll("*")].filter((n) => n.getBoundingClientRect().right > window.innerWidth + 0.5 && n.getClientRects().length && !n.closest(".mobile-home-quotas, .mobile-home-projects")).map((n) => n.className).slice(0, 5));
    expect(overflow).toEqual([]);
    await context.close();
  });
}
