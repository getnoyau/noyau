// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Courses is a catalogue plugin now: no built-in entry in the sidebar or the phone shortcuts, and the former
// page id falls back to the home page when the plugin is not installed (demo without plugins).
test.use({ serviceWorkers: "block" });

for (const theme of ["noyau", "light"]) for (const lang of ["fr", "en"]) {
  test(`navigation without the built-in Courses page, 1280 px (${theme}, ${lang})`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await seedStorage(page, { lang, theme, demoTheme: theme, local: { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) } });
    await page.goto("/?demo=1&view=groceries");
    const nav = page.locator(".main-nav").first();
    await expect(nav.locator('[data-nav-id="todos"]').first()).toBeVisible();
    await expect(nav.locator('[data-nav-id="groceries"]')).toHaveCount(0);
    await expect(page.locator(".groceries-app")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".main-nav" })).toEqual([]);
  });

  test(`phone Espace without Courses, 390 px (${theme}, ${lang})`, async ({ browser }) => {
    const context = await browser.newContext({ ...PHONE, serviceWorkers: "block" });
    const page = await context.newPage();
    await seedStorage(page, { lang, theme, demoTheme: theme, local: { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) } });
    await page.goto("/?demo=1");
    await page.locator('.ny-pill-bar [data-tab="space"]').click();
    const shortcuts = page.locator(".ny-space");
    await expect(shortcuts.locator(".ny-space-tile").first()).toBeVisible();
    await expect(shortcuts.getByRole("button", { name: /^(Courses|Groceries)/ })).toHaveCount(0);
    expect(await auditUi(page, { scope: ".ny-space", touchMin: 44 })).toEqual([]);
    await page.screenshot({ path: shotPath(`courses-shell-390-${theme}-${lang}.png`) });
    await context.close();
  });
}
