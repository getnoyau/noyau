// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Listening address: open to the network or limited to this computer, from the local and VPN cards.
for (const theme of ["noyau", "light"]) for (const [name, viewport] of [["bureau", { width: 1280, height: 900 }], ["téléphone", { width: 390, height: 844 }]]) {
  test(`Accès extérieur : ouvrir au réseau local ou limiter à cet ordinateur (${name}, ${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await page.addInitScript((theme) => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme); }, theme);
    await page.goto("/?demo=1&view=admin&section=exterieur");
    const block = page.getByTestId("xp-listen");
    await expect(block).toContainText("Noyau écoute sur le réseau", { timeout: 30_000 });
    const touchMin = viewport.width < 500 ? 40 : undefined;
    expect(await auditUi(page, { scope: ".xp-detail", touchMin })).toEqual([]);
    await block.getByRole("button", { name: "Limiter à cet ordinateur" }).click();
    await expect(block).toContainText("Noyau n'écoute que cet ordinateur");
    // The pointer would rest on the new button: the audit reads the resting colours, not the hover mix.
    await page.mouse.move(0, 0);
    expect(await auditUi(page, { scope: ".xp-detail", touchMin })).toEqual([]);
    await page.locator(".xp-detail", { has: block }).screenshot({ path: `.data/e2e-results/exposure-listen-${name}-${theme}.png` });
    await page.getByRole("radio", { name: /VPN \(Tailscale, WireGuard, ZeroTier/ }).click();
    await expect(page.getByTestId("xp-listen")).toContainText("Noyau n'écoute que cet ordinateur");
    await page.getByTestId("xp-listen").getByRole("button", { name: "Ouvrir au réseau local" }).click();
    await expect(page.getByTestId("xp-listen")).toContainText("Noyau écoute sur le réseau");
    expect(await auditUi(page, { scope: ".xp-detail", touchMin })).toEqual([]);
  });
}
