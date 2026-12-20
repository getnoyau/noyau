// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

// After an update the page's code arrives late: the page says it is loading instead of staying blank.
for (const [view, chunk, ready] of [["shared", /\/assets\/shared-view-[^/]+\.js$/, ".nysw"], ["skills", /\/assets\/skills-manager-[^/]+\.js$/, "main.content [class^='skills-']"]]) {
  for (const width of [1280, 390]) {
    test(`${view}: a loading state while its code arrives (${width} px)`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 860 }, ignoreHTTPSErrors: true, serviceWorkers: "block" });
      await noyau.login(context);
      const page = await context.newPage();
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route(chunk, async (route) => { await held; await route.continue(); });
      await page.goto(`${noyau.url}/?view=${view}`);
      const loading = page.locator("main.content .lazy-view-loading");
      await expect(loading).toBeVisible();
      // It fades in after 200 ms, so a quick load never flashes.
      await expect(loading).toHaveCSS("opacity", "1");
      expect(await auditUi(page, { scope: "main.content" })).toEqual([]);
      await page.screenshot({ path: shotPath(`lazy-${view}-loading-${width}.png`) });
      release();
      await expect(loading).toHaveCount(0);
      await expect(page.locator(ready).first()).toBeVisible();
      await context.close();
    });
  }
}
