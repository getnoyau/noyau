// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { PHONE } from "./helpers/devices.mjs";

let noyau;
test.beforeAll(async ({ browser }) => {
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: path.resolve("examples/plugins/hello") });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: [] });
  await noyau.api(context, "PATCH", "/api/plugins/hello", { enabled: true, availability: "admins" });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`plugin frame survives Projects navigation (${width}, ${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ ...(width === 390 ? PHONE : { viewport: { width, height: 860 } }), ignoreHTTPSErrors: true, serviceWorkers: "block" });
    await noyau.login(context);
    await noyau.api(context, "PATCH", "/api/profiles/admin", { theme });
    await seedStorage(context, { theme, lang: "fr" });
    const page = await context.newPage();
    let requests = 0;
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    await page.route("**/api/plugins/hello/frame/card", async (route) => {
      requests++;
      await pending;
      await route.continue();
    });
    try {
      await page.goto(`${noyau.url}/?view=plugin%3Ahello%2Fcard`);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const plugin = page.locator('[data-plugin-view="plugin:hello/card"]');
      const frame = plugin.frameLocator("iframe");
      await expect(plugin.locator(".ny-loading")).toBeVisible();
      expect(await auditUi(page, { scope: ".nyplug-page" })).toEqual([]);
      await page.screenshot({ path: shotPath(`plugin-loading-${width}-${theme}.png`) });
      release();
      await expect(frame.getByRole("button", { name: "Saluer Léa" })).toBeVisible();
      const readyStyle = await plugin.evaluate((el) => {
        const style = getComputedStyle(el);
        return [el.offsetWidth, style.paddingLeft, style.paddingRight];
      });
      if (width === 390) {
        // The frame takes the screen from the header to the bottom bar, and the page itself does not scroll.
        const box = await page.evaluate(() => {
          const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
          return { frame: rect(".nyplug-page:not([hidden]) > .nyplug-frame"), bar: rect(".ny-pill-bar").top, header: rect(".ny-m-viewbar").bottom, scroll: document.documentElement.scrollHeight - window.innerHeight };
        });
        expect(box.bar - box.frame.bottom).toBeGreaterThanOrEqual(0);
        expect(box.bar - box.frame.bottom).toBeLessThanOrEqual(32);
        expect(box.frame.top - box.header).toBeLessThanOrEqual(48);
        expect(box.scroll).toBeLessThanOrEqual(1);
      } else {
        // Same on a computer: no empty band under the frame.
        const box = await plugin.locator(".nyplug-frame").evaluate((el) => ({ below: window.innerHeight - el.getBoundingClientRect().bottom, scroll: document.documentElement.scrollHeight - window.innerHeight }));
        expect(box.below).toBeGreaterThanOrEqual(8);
        expect(box.below).toBeLessThanOrEqual(24);
        expect(box.scroll).toBeLessThanOrEqual(1);
      }
      // Keep local iframe state and the original document, not only cached HTML.
      await frame.locator("body").evaluate((body) => { body.dataset.retained = "yes"; });
      await page.screenshot({ path: shotPath(`plugin-ready-${width}-${theme}.png`) });
      expect(await auditUi(page, { scope: ".nyplug-page" })).toEqual([]);
      if (width === 390) {
        await page.locator('.ny-pill-bar [data-tab="space"]').click();
        await page.locator(".ny-space").getByRole("button", { name: /^Projets/ }).click({ timeout: 5000 });
      }
      else await page.locator('.main-nav [data-nav-id="projects"]').first().click();
      const projects = page.locator(".projects-page.workspace-index-page");
      await expect(projects).toBeVisible();
      await expect(plugin).toBeHidden();
      expect(await projects.evaluate((el) => {
        const style = getComputedStyle(el);
        return [el.offsetWidth, style.paddingLeft, style.paddingRight];
      })).toEqual(readyStyle);
      await page.goBack();
      await expect(frame.locator("body")).toHaveAttribute("data-retained", "yes");
      await expect(plugin.locator(".ny-loading")).toHaveCount(0);
      expect(requests).toBe(1);
    } finally { release(); await context.close(); }
  });
}
