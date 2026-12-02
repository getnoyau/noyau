// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Server unreachable while the device is online (e.g. a reissued local certificate): a reload offer that bypasses the
// service worker, so the browser can show its own warning instead of a silently cached shell.
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`serveur injoignable : proposition de rechargement, ${label}, ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
      await noyau.login(context);
      await context.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); }, theme);
      const page = await context.newPage();
      await page.goto(`${noyau.url}/`);
      await expect(page.locator(".app-shell, main").first()).toBeVisible({ timeout: 30_000 });
      let down = true;
      await page.route("**/version.json", (route) => down ? route.abort("connectionrefused") : route.continue());
      const banner = page.getByRole("button", { name: /Serveur injoignable depuis cette page/ });
      for (let i = 0; i < 3; i++) await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(banner).toBeVisible();
      expect(await auditUi(page, { scope: ".server-lost" })).toEqual([]);
      down = false;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(banner).toBeHidden();
      down = true;
      for (let i = 0; i < 3; i++) await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(banner).toBeVisible();
      down = false;
      const reload = page.waitForEvent("load");
      await banner.click();
      await reload;
      await context.close();
    });
  }
}
