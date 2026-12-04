// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Map on a phone: sheet open (list then card) and folded, dark and light.
// The map's SVG text is ignored: the audit measures its box before the view zoom.
test.use({ serviceWorkers: "block" });
for (const theme of ["noyau", "light"]) {
  test(`map on a phone, ${theme} theme`, async ({ page }) => {
    await seedStorage(page, { lang: null, demo: true });
    await page.setViewportSize(PHONE_VIEWPORT);
    await page.goto(`/?demo=1&view=map&project=atlas&theme=${theme}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const list = page.locator(".amap-panel.amap-list");
    await expect(list.locator(".amap-item").first()).toBeVisible();
    await waitForAnimations(page);
    const audit = () => auditUi(page, { scope: ".amap", ignore: ["svg"] });
    expect(await audit(), "list open").toEqual([]);
    expect((await list.locator(".amap-close").boundingBox()).height).toBeGreaterThanOrEqual(44);

    await list.locator(".amap-item").filter({ hasText: "File d'envoi" }).click();
    const sheet = page.locator(".amap-panel:not(.amap-list)");
    await expect(sheet.locator(".amap-back")).toBeVisible();
    await waitForAnimations(page);
    expect(await audit(), "card open").toEqual([]);
    // Zoom buttons stay above the sheet, never covered.
    const zoom = await page.locator(".amap-zoom").boundingBox();
    expect(zoom.y + zoom.height).toBeLessThanOrEqual((await sheet.boundingBox()).y);

    await sheet.locator(".amap-close").click();
    await expect(page.locator(".amap-panel-tab")).toBeVisible();
    expect(await audit(), "folded sheet").toEqual([]);
  });
}
