// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";

test("file and folder icons display as compact SVGs on mobile", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/file-icons.html");
  for (const kind of ["image", "folder"]) {
    const icon = page.locator(`[data-file-icon="${kind}"]`);
    await expect(icon.locator("svg path").first()).toHaveCount(1);
    await expect(icon).toHaveText("");
    const box = await icon.boundingBox();
    expect(box.width).toBeLessThanOrEqual(24);
  }
});
