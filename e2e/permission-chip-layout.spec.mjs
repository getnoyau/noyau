// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// The permission chip keeps its icon and label on one line, whatever order the lazy stylesheets load in.
for (const theme of ["noyau", "light"]) {
  test(`permissions chip on one line on desktop (${theme})`, async ({ page }) => {
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await seedStorage(page, { lang: null, demoTheme: theme });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const chip = page.locator(".agent-chat-actions .permission-chip").first();
    await expect(chip).toBeVisible({ timeout: 30_000 });
    const [icon, label, box] = await Promise.all([chip.locator("svg").boundingBox(), chip.locator("span").boundingBox(), chip.boundingBox()]);
    expect(Math.abs((icon.y + icon.height / 2) - (label.y + label.height / 2))).toBeLessThan(3);
    expect(label.x).toBeGreaterThan(icon.x + icon.width - 1);
    expect(box.height).toBeLessThanOrEqual(40);
    expect(await auditUi(page, { scope: ".agent-chat-actions" })).toEqual([]);
  });
}
