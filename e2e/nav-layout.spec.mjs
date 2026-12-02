// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Réorganiser le menu latéral : petit bouton à côté de la recherche, ordre et rubriques masquées gardés après rechargement.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 1280, height: 900, theme: "noyau", lang: "fr" },
  { width: 1280, height: 900, theme: "light", lang: "en" },
];

for (const item of CASES) {
  test(`menu réorganisable ${item.width}px ${item.theme} ${item.lang}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, locale: item.lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(({ theme, lang }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
      localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.removeItem("noyau:nav-layout");
    }, item);
    await page.goto("/?demo=1");
    const nav = page.locator(".ny-sidebar .main-nav");
    await nav.locator("button").first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    const labels = () => nav.locator(":scope > button").allInnerTexts();
    const before = await labels();
    const actionsHeight = await page.locator(".ny-sidebar-actions").evaluate((el) => el.getBoundingClientRect().height);

    const toggle = page.locator(".ny-nav-customize");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    // Le bouton tient dans la rangée existante : pas de ligne en plus.
    expect(await page.locator(".ny-sidebar-actions").evaluate((el) => el.getBoundingClientRect().height)).toBe(actionsHeight);
    const rows = page.locator(".ny-nav-edit li");
    await expect(rows).toHaveCount(before.length);
    // Chaque rubrique garde son icône visible (les icônes en trait seul n'ont pas de remplissage).
    const strokes = await rows.evaluateAll((items) => items.map((li) => { const svg = li.querySelector(":scope > span svg"); const style = svg && getComputedStyle(svg.querySelector("path, rect, circle") || svg); return style ? style.stroke !== "none" || style.fill !== "none" : false; }));
    expect(strokes.every(Boolean)).toBe(true);
    expect(await auditUi(page, { scope: ".ny-sidebar .main-nav", touchMin: 24 })).toEqual([]);

    // Clavier : la deuxième rubrique monte en tête.
    await rows.nth(1).locator(".ny-nav-grip").press("ArrowUp");
    // Souris : la première (Accueil, désormais 2e) glisse tout en bas.
    const grip = rows.nth(1).locator(".ny-nav-grip");
    const from = await grip.boundingBox();
    const to = await rows.last().boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    // Masquer la nouvelle première rubrique.
    await rows.first().locator(".ny-nav-eye").click();
    await expect(rows.first()).toHaveClass(/is-hidden/);
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");

    const expected = [...before.slice(2), before[0]];
    await expect.poll(labels).toEqual(expected);
    await page.reload();
    await nav.locator("button").first().waitFor();
    expect(await labels()).toEqual(expected);

    // Réinitialiser rend l'ordre d'origine.
    await toggle.click();
    await page.locator(".ny-nav-reset").click();
    await page.locator(".ny-nav-done").click();
    await expect.poll(labels).toEqual(before);
    await context.close();
  });
}
