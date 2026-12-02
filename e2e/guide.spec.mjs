// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); }); });

const bubble = (page) => page.locator(".ny-tour-bubble");
const STEPS = ["new-agent", "conversation", "terminal", "files", "quotas", "projects", "search", "settings", "help"];

// La bulle est entière à l'écran et le projecteur entoure une ancre visible de l'étape.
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

test("bureau : la visite d'accueil se pose sur chaque vrai élément, clavier compris", async ({ page }) => {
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

test("bureau : Passer ferme la visite et ne la relance pas ; relance depuis la palette et les Réglages", async ({ page }) => {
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
  // Démo : Claude Code et Codex connectés, un projet et des agents existent déjà.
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

test("bureau : centre d'aide par la touche ?, recherche et « Montre-moi »", async ({ page }) => {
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

test("bureau : l'assistant d'installation montre l'état de chaque compte et ce qui reste à faire", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?view=setup");
  const steps = page.getByRole("navigation", { name: "Étapes" });
  await expect(steps.getByRole("button")).toHaveCount(7);
  await steps.getByRole("button", { name: /Comptes/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Prêt : Claude Code" })).toBeVisible();
  const antigravity = page.locator('[data-engine="antigravity"]');
  await expect(antigravity).toContainText("Non installé");
  await expect(antigravity.getByRole("link", { name: "Instructions d'installation" })).toBeVisible();
  await expect(page.locator('[data-engine="claude"]')).toHaveClass(/ready/);
  await expect(page.locator('[data-engine="codex"]').getByRole("button", { name: "Se connecter" })).toBeVisible();
  // Étapes faites cochées d'après l'état réel.
  await expect(steps.getByRole("button", { name: /Projet/ })).toHaveClass(/done/);
  await steps.getByRole("button", { name: /Projet/ }).click();
  await expect(page.getByRole("button", { name: "Créer un autre projet" })).toBeVisible();
  await steps.getByRole("button", { name: /C'est prêt/ }).click();
  await expect(page.getByRole("button", { name: "Lancer un agent" })).toBeVisible();
  await page.getByRole("button", { name: "Terminer" }).click();
  await expect(page.locator(".setup-guide")).toHaveCount(0);
});

for (const width of [375, 390]) {
  test(`téléphone ${width} : visite dans l'écran, aide dans l'onglet Plus, cibles de 44 px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true, locale: "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); });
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
