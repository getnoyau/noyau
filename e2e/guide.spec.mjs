// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => {
  await seedStorage(page, { demo: true });
});

const bubble = (page) => page.locator(".ny-tour-bubble");
const STEPS = ["new-agent", "conversation", "terminal", "files", "quotas", "projects", "search", "settings", "help"];

// The bubble is entirely on screen and the spotlight surrounds a visible anchor of the step.
async function expectAnchored(page, step) {
  await expect(page.locator(".ny-tour")).toHaveAttribute("data-step", step);
  await expect(page.locator(".ny-tour")).not.toHaveClass(/waiting/);
  const viewport = page.viewportSize();
  const box = await bubble(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
  const spot = await page.locator(".ny-tour-spot").boundingBox();
  expect(spot, `projecteur de ${step}`).not.toBeNull();
  const centre = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 };
  const hit = await page.evaluate(({ x, y }) => [...document.querySelectorAll("[data-tour]")].some((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width && x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1;
  }), centre);
  expect(hit, `ancre sous le projecteur de ${step}`).toBe(true);
}

async function walkTour(page) {
  for (const [index, step] of STEPS.entries()) {
    await expect(bubble(page)).toContainText(`${index + 1} sur ${STEPS.length}`);
    await expectAnchored(page, step);
    await bubble(page).getByRole("button", { name: index === STEPS.length - 1 ? "Terminer" : "Suivant" }).click();
  }
  await expect(page.locator(".ny-tour")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:guide")))).toMatchObject({ tourSeen: true, tourDone: true });
}

test("desktop: the welcome tour lands on each real element, keyboard included", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?tour=welcome");
  await expect(bubble(page)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Lancer un agent" })).toBeVisible();
  await expect(bubble(page).getByRole("button", { name: "Suivant" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expectAnchored(page, "conversation");
  await expect(page.locator('[data-tour="composer"]')).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expectAnchored(page, "new-agent");
  await walkTour(page);
});

test("desktop: Passer closes the tour and does not restart it; restart from the palette and the Réglages", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?tour=welcome");
  await bubble(page).getByRole("button", { name: "Passer la visite" }).click();
  await expect(page.locator(".ny-tour")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:guide")))).toMatchObject({ tourSeen: true });

  const palette = page.getByRole("dialog", { name: "Palette de commandes" });
  await expect(async () => { await page.keyboard.press("Control+k"); await expect(palette).toBeVisible({ timeout: 500 }); }).toPass();
  await palette.getByRole("textbox").fill("visite");
  await palette.getByRole("option", { name: /Visite guidée/ }).click();
  await expectAnchored(page, "new-agent");
  await page.keyboard.press("Escape");
  await expect(page.locator(".ny-tour")).toHaveCount(0);

  await page.goto("/?view=settings&section=aide");
  const section = page.locator("#reglages-aide");
  await expect(section.getByRole("heading", { name: "Prise en main", exact: true })).toBeVisible();
  // Demo: Claude Code and Codex connected, a project and agents already exist.
  await expect(section.locator('[data-check="engine"]')).toHaveClass(/done/);
  await expect(section.locator('[data-check="agent"]')).toHaveClass(/done/);
  await expect(section.locator('[data-check="tour"]')).not.toHaveClass(/done/);
  // One entry for the tour until it is done, then "Revoir la visite".
  await expect(section.getByRole("button", { name: "Revoir la visite" })).toHaveCount(0);
  await section.locator('[data-check="tour"]').getByRole("button", { name: "Commencer" }).click();
  await walkTour(page);
  await page.goto("/?view=settings&section=aide");
  await expect(page.locator('#reglages-aide [data-check="tour"]')).toHaveClass(/done/);
  await expect(page.locator("#reglages-aide").getByRole("button", { name: "Revoir la visite" })).toBeVisible();
});

test("desktop: help center via the ? key, search and « Montre-moi »", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".ny-sidebar, .sidebar").first()).toBeVisible();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Aide et prise en main" });
  await expect(help).toBeVisible();
  await expect(help.getByRole("searchbox", { name: "Chercher dans l'aide" })).toBeFocused();
  await expect(help.locator(".ny-help-topic")).toHaveCount(10);
  await help.getByRole("searchbox").fill("tmux");
  await expect(help.locator(".ny-help-topic")).toHaveCount(1);
  await help.getByRole("searchbox").fill("zzz");
  await expect(help.getByText("Aucune fiche ne correspond.")).toBeVisible();
  await help.getByRole("searchbox").fill("quota");
  await help.getByRole("button", { name: "Montre-moi : Quotas des abonnements" }).click();
  await expect(help).toHaveCount(0);
  await expectAnchored(page, "quotas");
  await expect(bubble(page).locator(".ny-tour-count")).toHaveCount(0);
  await bubble(page).getByRole("button", { name: "Compris" }).click();
  await expect(page.locator(".ny-tour")).toHaveCount(0);

  await page.getByRole("button", { name: "Aide et prise en main" }).first().click();
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: "Montre-moi : Vue terminal" }).click();
  await expectAnchored(page, "terminal");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Aide et prise en main" }).first().click();
  await help.getByRole("button", { name: /Assistant d'installation/ }).click();
  await expect(page.locator(".setup-guide")).toBeVisible();
});

test("desktop: the setup wizard shows each account's state and what is left to do", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=setup");
  const steps = page.getByRole("navigation", { name: "Étapes" });
  // Three steps: profile, accounts, then project and first agent.
  await expect(steps.getByRole("button")).toHaveCount(3);
  await steps.getByRole("button", { name: /Comptes/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Prêt : Claude Code" })).toBeVisible();
  const antigravity = page.locator('[data-engine="antigravity"]');
  await expect(antigravity).toContainText("Non installé");
  await expect(antigravity.getByRole("link", { name: "Instructions d'installation" })).toBeVisible();
  await expect(page.locator('[data-engine="claude"]')).toHaveClass(/ready/);
  await expect(page.locator('[data-engine="codex"]').getByRole("button", { name: "Se connecter" })).toBeVisible();
  // Completed steps are checked from the real state.
  await expect(steps.getByRole("button", { name: /Lancer/ })).toHaveClass(/done/);
  await steps.getByRole("button", { name: /Lancer/ }).click();
  await expect(page.getByRole("button", { name: "Créer un autre projet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lancer un agent" })).toBeVisible();
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.locator(".setup-guide")).toHaveCount(0);
});

for (const width of [375, 390]) {
  test(`phone ${width}: tour on screen, help in Espace then Menu, 44 px targets`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await seedStorage(page, { demo: true });
    await page.goto("/?tour=welcome");
    await expect(bubble(page)).toBeVisible();
    for (const [index, step] of STEPS.entries()) {
      await expectAnchored(page, step);
      for (const button of await bubble(page).locator("footer button").all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
      await bubble(page).getByRole("button", { name: index === STEPS.length - 1 ? "Terminer" : "Suivant" }).tap();
    }
    await expect(page.locator(".ny-tour")).toHaveCount(0);

    await page.goto("/");
    await page.locator('[data-tour="more"]').tap();
    await page.locator(".ny-space").getByRole("button", { name: "Menu" }).tap();
    await page.getByRole("button", { name: "Aide et prise en main" }).last().tap();
    const help = page.getByRole("dialog", { name: "Aide et prise en main" });
    await expect(help).toBeVisible();
    const box = await help.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    for (const button of await help.locator(".ny-help-topic button").all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await help.getByRole("button", { name: "Montre-moi : Fichiers du projet" }).tap();
    await expectAnchored(page, "files");
    await context.close();
  });
}
