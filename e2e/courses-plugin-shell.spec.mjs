// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Courses is a catalogue plugin now: no built-in entry in the sidebar or the phone shortcuts, and the former
// page id falls back to the home page when the plugin is not installed (demo without plugins).
test.use({ serviceWorkers: "block" });

for (const theme of ["noyau", "light"]) for (const lang of ["fr", "en"]) {
  test(`navigation without the built-in Courses page, 1280 px (${theme}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.addInitScript(({ theme, lang }) => { localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); }, { theme, lang });
    await page.goto("/?demo=1&view=groceries");
    const nav = page.locator(".main-nav").first();
    await expect(nav.locator('[data-nav-id="todos"]').first()).toBeVisible();
    await expect(nav.locator('[data-nav-id="groceries"]')).toHaveCount(0);
    await expect(page.locator(".groceries-app")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".main-nav" })).toEqual([]);
  });

  test(`phone home shortcuts without Courses, 390 px (${theme}, ${lang})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(({ theme, lang }) => { localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); }, { theme, lang });
    await page.goto("/?demo=1");
    const shortcuts = page.locator(".mobile-home-shortcuts");
    await expect(shortcuts.getByRole("button").first()).toBeVisible();
    await expect(shortcuts.getByRole("button", { name: /Courses|Groceries/ })).toHaveCount(0);
    expect(await auditUi(page, { scope: ".mobile-home-shortcuts", touchMin: 40 })).toEqual([]);
    await shortcuts.scrollIntoViewIfNeeded(); await page.screenshot({ path: `.data/e2e-results/courses-shell-390-${theme}-${lang}.png` });
    await context.close();
  });
}
