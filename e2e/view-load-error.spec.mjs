// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block" });

// After a deploy the old hashed chunk is gone: one silent reload, then a centred fallback if it still fails.
for (const [name, viewport] of [["bureau", { width: 1280, height: 800 }], ["telephone", PHONE_VIEWPORT]]) {
  for (const theme of ["dark", "light"]) {
    test(`terminal not found: centered fallback screen (${name}, ${theme})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedDemo(page, { theme, tourSeen: true });
      await page.route(/\/(assets\/terminal-view-[^/]+\.js|src\/views\/terminal-view\.jsx)(\?.*)?$/, (route) => route.fulfill({ status: 404, body: "" }));
      await page.goto("/?demo=1&session=demo-atlas-checkout");
      const fallback = page.locator(".view-load-error");
      // The page reloads itself once; the second miss shows the fallback.
      await expect(fallback).toBeVisible({ timeout: 20_000 });
      await expect(fallback.getByRole("button", { name: "Recharger la page" })).toBeVisible();
      const box = await page.locator("main").boundingBox();
      const label = await fallback.locator("b").boundingBox();
      expect(Math.abs((label.x + label.width / 2) - (box.x + box.width / 2))).toBeLessThan(4);
      expect(Math.abs((label.y + label.height / 2) - (box.y + box.height / 2))).toBeLessThan(60);
      expect(await auditUi(page, { scope: ".view-load-error" })).toEqual([]);
      await page.screenshot({ path: shotPath(`view-load-error-${name}-${theme}.png`) });
    });
  }
}
