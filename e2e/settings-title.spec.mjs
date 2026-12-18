// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Settings and Administration carry their own title above the side navigation: the top bar does not repeat it.
test.use({ serviceWorkers: "block" });

const VIEWS = [
  { view: "settings", ready: ".ny-settings" },
  { view: "admin", ready: ".ny-settings" },
];

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`Settings and Administration show one title at ${viewport.width}px`, async ({ context }, info) => {
    test.setTimeout(180_000);
    for (const theme of ["noyau", "light"]) {
      for (const { view, ready } of VIEWS) {
        const label = `${view} ${viewport.width}px ${theme}`;
        // One fresh page per view: Firefox aborts a navigation that lands while the previous page is still busy.
        const page = await context.newPage();
        await page.setViewportSize(viewport);
        await page.goto(`/?demo=1&theme=${theme}&view=${view}`, { waitUntil: "domcontentloaded" });
        await page.locator(ready).first().waitFor({ state: "visible", timeout: 60_000 });
        await waitForAnimations(page);
        await page.screenshot({ path: info.outputPath(`${view}-${theme}.png`) });
        expect.soft(await page.locator("h1:visible").count(), `${label}: one visible title`).toBe(1);
        await expect.soft(page.locator(".ny-topbar-title"), `${label}: no title in the top bar`).toHaveCount(0);
        const issues = await auditUi(page, { anatomy: true });
        expect.soft(issues.filter((issue) => issue.startsWith("en-tête de page en double")), `${label}: duplicate header`).toEqual([]);
        for (const scope of [".ny-topbar", ".ny-settings-side"]) {
          if (await page.locator(`${scope}:visible`).count()) expect.soft(await auditUi(page, { scope }), `auditUi ${scope} ${label}`).toEqual([]);
        }
        await page.close();
      }
    }
  });
}
