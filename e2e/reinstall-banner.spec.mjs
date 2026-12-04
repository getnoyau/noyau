// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 1280, theme: "noyau", lang: "fr" },
  { width: 1280, theme: "light", lang: "en" },
  { width: 390, theme: "noyau", lang: "en" },
  { width: 390, theme: "light", lang: "fr" },
];

for (const item of CASES) {
  test(`reinstall banner ${item.width} px, ${item.theme}, ${item.lang}: one click retries, error kept, gone once done`, async ({ page }) => {
    await page.setViewportSize({ width: item.width, height: 800 });
    await seedStorage(page, { lang: item.lang });
    await page.goto(`/e2e/reinstall-banner.html?theme=${item.theme}`);
    const banner = page.locator(".nyplug-reinstall");
    await expect(banner).toContainText(item.lang === "en" ? "To reinstall: Calendar" : "À réinstaller : Calendrier");
    expect(await auditUi(page, { scope: ".nyplug-reinstall" })).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`reinstall-banner-${item.width}-${item.theme}-${item.lang}.png`) });
    const button = banner.getByRole("button", { name: item.lang === "en" ? "Reinstall" : "Réinstaller" });
    await button.click();
    await expect(banner).toContainText("Le serveur du catalogue ne répond pas.");
    await button.click();
    await expect(banner).toHaveCount(0);
    expect((await page.evaluate(() => window.apiCalls)).filter((call) => call.method === "POST")).toHaveLength(2);
  });
}
