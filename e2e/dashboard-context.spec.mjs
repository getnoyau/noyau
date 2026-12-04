// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const width of [1280, 390]) {
  for (const theme of ["noyau", "light"]) {
    test(`context gauge at ${width}px, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      await page.goto(`/e2e/dashboard-context.html?lang=fr&theme=${theme}`);
      const gauge = page.locator(".context-gauge");
      await expect(gauge).toHaveAttribute("title", "40% de contexte restant");
      expect(await auditUi(page, { scope: ".context-gauge" })).toEqual([]);
      await page.screenshot({ path: shotPath(`context-${width}-${theme}.png`) });
      await page.goto(`/e2e/dashboard-context.html?lang=en&theme=${theme}`);
      await expect(gauge).toHaveAttribute("title", "40% context remaining");
    });
  }
}
