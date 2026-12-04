// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Phone home (mockups 01, 02, 09). MOBILE_NAV_CAPTURE=<folder> keeps the screenshots.
const dir = process.env.MOBILE_NAV_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function start(page, theme) {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, theme);
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-home")).toBeVisible();
}

for (const theme of ["noyau", "light"]) test.describe(`theme ${theme}`, () => {
  test("home: greeting, status, agent cards, input", async ({ page }) => {
    await start(page, theme);
    const home = page.locator(".ny-home");
    await expect(home.locator(".ny-home-hello h1")).toHaveText(/^(Bonjour|Bon après-midi|Bonsoir)/);
    await expect(home.locator(".ny-home-status")).not.toBeEmpty();
    await expect(home.locator(".ny-home-card").first()).toBeVisible();
    await expect(home.getByRole("textbox", { name: "Demande à un agent" })).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-home" })).toEqual([]);
    for (const scope of [".ny-home-top", ".ny-home-agents", ".ny-home-composer"]) expect(await auditUi(page, { scope, touchMin: 44 })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (dir) await page.screenshot({ path: shotPath(`01-accueil-${theme}.png`, dir) });

    // A waiting agent is tinted and answers in place.
    const waiting = home.locator(".ny-home-card.waiting").first();
    if (await waiting.count()) {
      await waiting.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: ".ny-home-card.waiting", touchMin: 44 })).toEqual([]);
      await waiting.getByRole("button", { name: "Répondre" }).click();
      await expect(page.locator('form[data-tour="composer"] textarea')).toBeVisible();
    }
  });

  test("home: the input grows, picks engine and project, then starts the agent", async ({ page }) => {
    await start(page, theme);
    const field = page.getByRole("textbox", { name: "Demande à un agent" });
    await field.click();
    await field.fill("Ajoute un mode sombre à la page tarifs");
    const composer = page.locator(".ny-home-composer");
    await expect(composer).toHaveClass(/open/);
    await expect(page.locator(".ny-home")).toHaveClass(/is-composing/);
    // The cards stay in place under a scrim that folds the field when tapped.
    await expect(page.locator(".ny-home-scrim")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-home-composer", touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`02-saisie-${theme}.png`, dir) });

    await composer.getByRole("button", { name: /^Moteur/ }).click();
    const engines = page.getByRole("dialog", { name: "Moteur" });
    await expect(engines.locator(".ny-sheet-row").first()).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: '[role="dialog"] .ny-sheet-list', touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`08-moteur-${theme}.png`, dir) });
    await engines.getByRole("button", { name: /Codex/ }).click();
    await expect(composer.getByRole("button", { name: "Moteur : Codex" })).toBeVisible();

    await composer.getByRole("button", { name: /^Projet/ }).click();
    const projects = page.getByRole("dialog", { name: "Projet" });
    await projects.locator(".ny-sheet-row").nth(1).click();
    await expect(composer.getByRole("button", { name: "Projet : Sans projet" })).toHaveCount(0);

    await composer.getByRole("button", { name: "Envoyer" }).click();
    await expect(page.locator(".ny-home")).toHaveCount(0);
    await expect(page.locator('form[data-tour="composer"]')).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation avec Ajoute un mode sombre à la page tarifs" })).toBeVisible();
  });
});
