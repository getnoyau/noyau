// SPDX-License-Identifier: AGPL-3.0-only
// Views split out of the entry bundle (apps/web/src/views/*) show a skeleton shaped like the view while their chunk downloads.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.slow();

const VIEWS = [
  { view: "todos", module: /\/src\/views\/todos-view\.jsx/, kind: "board", loaded: ".todos-page" },
  { view: "settings", module: /\/src\/views\/settings-view\.jsx/, kind: "settings", loaded: ".settings-page, .settings-layout" },
  { view: "projects", module: /\/src\/views\/projects-view\.jsx/, kind: "list", loaded: ".page:not(.view-skeleton)" },
];

for (const { view, module, kind, loaded } of VIEWS) {
  for (const width of [1280, 390]) {
    for (const theme of ["noyau", "light"]) {
      test(`${view}: skeleton while the view loads, ${width}px, ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 820 });
        await seedStorage(page, { local: { "noyau:onboarding-dismissed": "1" } });
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        await page.route(module, async (route) => { await held; await route.continue(); });
        await page.goto(`/?demo=1&theme=${theme}&view=${view}`);
        const skeleton = page.locator(`.view-skeleton.vsk-${kind}`);
        await expect(skeleton).toBeVisible({ timeout: 30_000 });
        await expect(skeleton).toHaveAttribute("aria-busy", "true");
        await expect(skeleton).not.toContainText(/Chargement/);
        const box = await skeleton.boundingBox();
        expect(box.width).toBeGreaterThan(width < 760 ? 300 : 600);
        expect(box.height).toBeGreaterThan(200);
        expect(await auditUi(page, { scope: ".view-skeleton" })).toEqual([]);
        release();
        await expect(page.locator(loaded).first()).toBeVisible({ timeout: 30_000 });
        await expect(skeleton).toHaveCount(0);
      });
    }
  }
}
