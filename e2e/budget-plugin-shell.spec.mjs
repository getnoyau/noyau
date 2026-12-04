// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { mockApi } from "./helpers/api-mock.mjs";

// Budget is a catalogue plugin now: no built-in entry in the sidebar or the phone shortcuts, and the former
// page id falls back to the home page when the plugin is not installed (demo without plugins).
test.use({ serviceWorkers: "block" });
const GUIDE_DONE = { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) };

for (const theme of ["noyau", "light"]) for (const lang of ["fr", "en"]) {
  test(`navigation without the built-in Budget page, 1280 px (${theme}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await seedStorage(page, { lang, theme, demoTheme: theme, local: GUIDE_DONE });
    await page.goto("/?demo=1&view=finances");
    const nav = page.locator(".main-nav").first();
    await expect(nav.locator('[data-nav-id="todos"]').first()).toBeVisible();
    await expect(nav.locator('[data-nav-id="finances"]')).toHaveCount(0);
    await expect(page.locator(".finance-app, .budget-app")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".main-nav" })).toEqual([]);
  });

  test(`phone Espace without Budget, 390 px (${theme}, ${lang})`, async ({ browser }) => {
    const context = await browser.newContext({ ...PHONE, serviceWorkers: "block" });
    const page = await context.newPage();
    await seedStorage(page, { lang, theme, demoTheme: theme, local: GUIDE_DONE });
    await page.goto("/?demo=1");
    await page.locator('.ny-pill-bar [data-tab="space"]').click();
    const shortcuts = page.locator(".ny-space");
    await expect(shortcuts.locator(".ny-space-tile").first()).toBeVisible();
    await expect(shortcuts.getByRole("button", { name: /^Budget/ })).toHaveCount(0);
    expect(await auditUi(page, { scope: ".ny-space", touchMin: 44 })).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`budget-shell-390-${theme}-${lang}.png`) });
    await context.close();
  });
}

for (const width of [1280, 390]) {
  test(`disabled Budget disappears without reloading at ${width} px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await seedStorage(page, { lang: "fr", theme: "noyau", local: GUIDE_DONE });
    let enabled = true;
    const budget = { id: "noyau-budget", kind: "community", views: [{ id: "finances", title: "Budget", kind: "frame", nav: "sidebar" }] };
    await mockApi(page, { respond: (path) => {
      if (path === "/api/config") return { modules: {}, setupCompleted: true };
      if (path === "/api/plugins/contributions") return { plugins: enabled ? [budget] : [] };
    } });
    await page.goto("/");
    const scope = width === 390 ? ".ny-space" : ".main-nav";
    if (width === 390) {
      await page.locator('.ny-pill-bar [data-tab="space"]').click();
      // Plugin pages are listed in Espace only while searching.
      await page.locator(".ny-space-search input").fill("Budget");
    }
    const nav = page.locator(scope).first();
    const item = nav.getByRole("button", { name: /^Budget/ });
    await expect(item).toBeVisible();
    enabled = false;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(item).toHaveCount(0);
    if (width === 390) await page.locator(".ny-space-search input").fill("");
    expect(await auditUi(page, width === 390 ? { scope, touchMin: 44 } : { scope })).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(`disabled-budget-${width}.png`) });
  });
}
