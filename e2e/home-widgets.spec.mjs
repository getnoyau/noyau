// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Home: weather, PC sensors and resources are set per profile (Réglages > Accueil); an administrator can hide some for everyone.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => {
  await seedStorage(page, { demo: true });
});

const home = (page) => page.getByRole("navigation").getByRole("button", { name: "Accueil", exact: true }).first();

test("desktop: each widget can be turned off from Réglages, the administrator can hide it for everyone", async ({ page }) => {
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
  // Administrator: sensors disappear for everyone, the personal switch greys out with the reason.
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
  test(`phone ${width} px: Système section reduced to controls when sensors and weather are off`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await seedStorage(page, { demo: true });
    await page.goto("/?demo=1&view=settings&section=accueil");
    for (const name of ["Météo", "Capteurs du PC", "Ressources"]) {
      const toggle = page.getByRole("switch", { name: `Afficher : ${name}` });
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    }
    await page.evaluate(() => { history.pushState({}, "", "/?demo=1"); window.dispatchEvent(new PopStateEvent("popstate")); });
    const dashboard = page.locator(".mobile-dashboard");
    if (!(await dashboard.isVisible())) await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("button", { name: "Accueil", exact: true }).click();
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
