// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Home-screen widgets and the Live Activity open the app through noyau:// links routed by main.jsx.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); }); });

for (const action of [{ action: "agent", session: "demo-atlas-checkout" }, { action: "message", session: "demo-atlas-checkout" }, { action: "dictate", session: "demo-atlas-checkout" }]) {
  test(`widget « ${action.action} » ouvre l'agent sans planter`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?demo=1");
    await expect(page.locator(".dashboard-desktop-details, .mobile-home, main").first()).toBeVisible();
    await page.evaluate((detail) => { (window.__noyauWidgetActions ||= []).push(detail); window.dispatchEvent(new CustomEvent("noyau:widget-action", { detail })); }, action);
    await expect(page.locator('form[data-tour="composer"]')).toBeVisible();
    await expect(page.getByText("L'interface a rencontré une erreur")).toHaveCount(0);
    expect(errors.filter((message) => /is not a function/.test(message))).toEqual([]);
  });
}
