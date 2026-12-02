// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// VPN card: every detected VPN shows by name, and a generic guide covers the ones without their own steps.
for (const theme of ["noyau", "light"]) for (const [name, viewport] of [["bureau", { width: 1280, height: 900 }], ["téléphone", { width: 390, height: 844 }]]) {
  test(`VPN détectés et guide générique (${name}, ${theme})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript((theme) => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme); }, theme);
    await page.goto("/?demo=1&view=admin&section=exterieur");
    const card = page.getByRole("radio", { name: /VPN \(Tailscale, WireGuard, ZeroTier/ });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.click();
    const states = page.locator(".xp-states").first();
    await expect(states).toContainText("ZeroTier · 10.147.17.4");
    await expect(page.getByRole("heading", { name: "Autre VPN" })).toBeVisible();
    await page.locator(".xp-detail", { hasText: "Autre VPN" }).screenshot({ path: `.data/e2e-results/exposure-vpn-${name}-${theme}.png` });
    expect(await auditUi(page, { scope: ".xp-detail", touchMin: viewport.width < 500 ? 40 : undefined })).toEqual([]);
  });
}
