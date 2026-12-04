// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Home-screen widgets and the Live Activity open the app through noyau:// links routed by main.jsx.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => { await seedStorage(page, { demo: true }); });

for (const action of [{ action: "agent", session: "demo-atlas-checkout" }, { action: "message", session: "demo-atlas-checkout" }, { action: "dictate", session: "demo-atlas-checkout" }]) {
  test(`widget "${action.action}" opens the agent without crashing`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize(PHONE_VIEWPORT);
    await page.goto("/?demo=1");
    await expect(page.locator(".dashboard-desktop-details, .mobile-home, main").first()).toBeVisible();
    await page.evaluate((detail) => { (window.__noyauWidgetActions ||= []).push(detail); window.dispatchEvent(new CustomEvent("noyau:widget-action", { detail })); }, action);
    await expect(page.locator('form[data-tour="composer"]')).toBeVisible();
    await expect(page.getByText("L'interface a rencontré une erreur")).toHaveCount(0);
    expect(errors.filter((message) => /is not a function/.test(message))).toEqual([]);
  });
}
