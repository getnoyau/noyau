// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Server unreachable while the device is online (e.g. a reissued local certificate): a reload offer that bypasses the
// service worker, so the browser can show its own warning instead of a silently cached shell.
let noyau;
test.describe.configure({ mode: "parallel", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", PHONE_VIEWPORT]]) {
  for (const theme of ["noyau", "light"]) {
    test(`serveur injoignable : proposition de rechargement, ${label}, ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
      await noyau.login(context);
      await seedStorage(context, { theme });
      const page = await context.newPage();
      await page.goto(`${noyau.url}/`);
      await expect(page.locator(".app-shell, main").first()).toBeVisible({ timeout: 30_000 });
      let down = true;
      await page.route("**/version.json", (route) => down ? route.abort("connectionrefused") : route.continue());
      const banner = page.locator(".nysl");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      // Shown after 12 s without an answer: an ordinary restart stays silent.
      await expect(banner).toBeVisible({ timeout: 25_000 });
      // The isolated profile always loads the dark theme.
      await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
      expect(await auditUi(page, { scope: ".nysl" })).toEqual([]);
      await page.screenshot({ path: `test-results/server-lost-${viewport.width}-${theme}.png` });
      const retry = banner.getByRole("button", { name: "Réessayer maintenant" });
      await retry.click();
      await expect(retry).toBeEnabled();
      await expect(banner).toBeVisible();
      down = false;
      await retry.click();
      await expect(banner).toBeHidden({ timeout: 2_500 });
      down = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      // Shown after 12 s without an answer: an ordinary restart stays silent.
      await expect(banner).toBeVisible({ timeout: 25_000 });
      down = false;
      const reload = page.waitForEvent("load");
      await banner.getByRole("button", { name: "Recharger" }).click();
      await reload;
      await context.close();
    });
  }
}
