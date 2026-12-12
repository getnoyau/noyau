// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// One inbox for what needs the founder: the bell in the header, in the agent view and on the phone, dark and light.
test.use({ serviceWorkers: "block" });
const shots = ".data/e2e-results/inbox";

for (const theme of ["noyau", "light"]) {
  for (const [device, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
    test(`inbox on ${device}, ${theme} theme`, async ({ page }) => {
      await seedStorage(page, { lang: null, demo: true });
      await page.setViewportSize(viewport);
      await page.goto(`/?demo=1&theme=${theme}`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const bell = page.getByRole("button", { name: /Boîte de réception : \d+ vous attendent/ }).first();
      await expect(bell).toBeVisible();
      // The old « To handle » button is gone: one place only.
      await expect(page.locator(".inbox-button")).toHaveCount(0);
      await bell.click();
      const panel = page.getByRole("dialog", { name: "Boîte de réception" });
      await expect(panel.locator(".nyc-section").first()).toHaveText("Vous attend");
      await waitForAnimations(page);
      expect(await auditUi(page, { scope: ".nyc-panel" })).toEqual([]);
      await page.screenshot({ path: `${shots}/home-${device}-${theme}.png` });
    });
  }

  test(`agent view: bell in the toolbar on desktop, menu tile on phone, ${theme} theme`, async ({ page }) => {
    await seedStorage(page, { lang: null, demo: true });
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await page.goto(`/?demo=1&theme=${theme}&session=demo-atlas-checkout`);
    const toolbar = page.locator(".terminal-toolbar");
    await expect(toolbar.locator(".nyc-bell")).toBeVisible();
    expect(await auditUi(page, { scope: ".terminal-toolbar" })).toEqual([]);
    await toolbar.locator(".nyc-bell").click();
    await expect(page.getByRole("dialog", { name: "Boîte de réception" })).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyc-panel" })).toEqual([]);
    await page.screenshot({ path: `${shots}/agent-desktop-${theme}.png` });

    await page.setViewportSize(PHONE_VIEWPORT);
    await page.goto(`/?demo=1&theme=${theme}&session=demo-atlas-checkout`);
    await page.locator(".terminal-toolbar .ny-thread-more").click();
    await page.getByRole("button", { name: /Boîte de réception/ }).click();
    const sheet = page.locator(".nyc-panel.nyc-sheet");
    await expect(sheet).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyc-panel" })).toEqual([]);
    await page.screenshot({ path: `${shots}/agent-phone-${theme}.png` });
  });
}
