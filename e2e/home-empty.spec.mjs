// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Première installation (?demo=empty) : accueil sans moteur expliqué, aucun module coupé proposé, aide sans double contour, visite lisible au téléphone.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
const seed = (page, guide = { tourDone: true, tourSeen: true }) => page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:guide", JSON.stringify(value)); }, guide);

test("bureau : aucun moteur, une phrase et « Connecter un moteur », pas de carte Budget", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto("/?demo=empty");
  const quotas = page.locator(".dashboard-desktop-details .quota-metric");
  await expect(quotas).toContainText("Aucun moteur connecté pour l'instant.");
  await expect(page.getByText("Relevé indisponible")).toHaveCount(0);
  await expect(page.locator(".future-grid")).toHaveCount(0);
  await quotas.getByRole("button", { name: "Connecter un moteur" }).click();
  await expect(page.locator("#reglages-moteurs")).toBeInViewport();
});

test("bureau : la recherche de l'aide n'a qu'un contour au focus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto("/?demo=1");
  const help = page.locator(".ny-help-button").first();
  await help.click();
  const input = page.getByRole("searchbox", { name: "Chercher dans l'aide" });
  await input.focus();
  await page.keyboard.type("agent");
  expect(await input.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  expect(await input.evaluate((el) => getComputedStyle(el.closest(".ny-help-search")).borderColor)).not.toBe("");
});

for (const width of [375, 390]) {
  test(`téléphone ${width} px : raccourcis sans module coupé, bulle de visite hors de sa cible`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await seed(page);
    await page.goto("/?demo=empty");
    const dashboard = page.locator(".mobile-dashboard");
    await expect(dashboard.getByRole("button", { name: "Connecter un moteur" })).toBeVisible();
    const shortcuts = dashboard.locator(".mobile-home-shortcuts");
    await expect(shortcuts.getByRole("button", { name: /Tâches/ })).toBeVisible();
    await expect(shortcuts.getByRole("button", { name: /Budget|Courses/ })).toHaveCount(0);

    await page.goto("/?demo=1&tour=welcome");
    const bubble = page.locator(".ny-tour-bubble");
    await expect(bubble).toBeVisible();
    await expect(page.locator(".ny-tour-spot")).toBeVisible();
    // Measure the settled layout: the bubble slides in and its fractional offset would skew the boxes.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.target?.closest?.(".ny-tour-bubble, .ny-tour-spot")).map((a) => a.finished)));
    const [b, s, k] = await Promise.all([bubble, page.locator(".ny-tour-spot"), page.locator(".ny-tour-skip")].map((item) => item.boundingBox()));
    const overlap = !(b.x >= s.x + s.width || s.x >= b.x + b.width || b.y >= s.y + s.height || s.y >= b.y + b.height);
    expect(overlap).toBe(false);
    expect(k.height).toBeGreaterThanOrEqual(44);
    await context.close();
  });
}
