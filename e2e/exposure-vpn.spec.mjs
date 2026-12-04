// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedDemo } from "./helpers/storage.mjs";

// VPN card: every detected VPN shows by name, and a generic guide covers the ones without their own steps.
for (const theme of ["noyau", "light"]) for (const [name, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`VPNs detected and generic guide (${name}, ${theme})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedDemo(page, { theme, lang: null });
    await page.goto("/?demo=1&view=admin&section=exterieur");
    await page.getByText("Autres méthodes (avancé)").click({ timeout: 30_000 });
    const card = page.getByRole("radio", { name: /VPN \(Tailscale, WireGuard, ZeroTier/ });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.click();
    const states = page.locator(".xp-states").first();
    await expect(states).toContainText("ZeroTier · 10.147.17.4");
    await expect(page.getByRole("heading", { name: "Autre VPN" })).toBeVisible();
    await page.locator(".xp-detail", { hasText: "Autre VPN" }).screenshot({ path: shotPath(`exposure-vpn-${name}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".xp-detail", touchMin: viewport.width < 500 ? 40 : undefined })).toEqual([]);
  });
}
