// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

const TOKEN = "npd_once-only-token-0123456789";
const open = async (page, { width = 1280, lang = "fr", theme = "noyau", query = "" } = {}) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedStorage(page, { lang });
  await page.goto(`/e2e/plugin-device-access.html?theme=${theme}${query}`);
};

test("plugin devices: pair a device, see its token once, revoke it", async ({ page }) => {
  await open(page);
  const section = page.locator('[data-plugin-devices="pantry"]');
  await expect(page.getByText("Accès des plugins")).toBeVisible();
  await expect(page.locator('[data-plugin-devices="notes"]')).toHaveCount(0);
  await expect(section).toContainText("Tablette du salon");
  await expect(section).toContainText("1 accès actif, valable 90 jours.");

  await section.getByRole("button", { name: "Associer un appareil" }).click();
  await section.getByLabel("Nom de l'appareil").fill("Téléphone de la cuisine");
  await section.getByRole("button", { name: "Créer l'accès" }).click();
  const token = section.getByRole("status");
  await expect(token).toContainText(TOKEN);
  await expect(token).toContainText("/api/plugins/pantry/device");
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "POST")).toEqual({ url: "/api/plugins/pantry/devices", method: "POST", body: { label: "Téléphone de la cuisine" } });
  await expect(section).toContainText("2 accès actifs, chacun valable 90 jours.");
  await section.getByRole("button", { name: "C'est noté" }).click();
  expect(await page.evaluate((secret) => document.body.innerHTML.includes(secret), TOKEN)).toBe(false);

  const row = section.locator("li", { hasText: "Tablette du salon" });
  await row.getByRole("button", { name: "Révoquer" }).click();
  await row.getByRole("button", { name: "Révoquer ?" }).click();
  await expect(section.getByText("Tablette du salon")).toHaveCount(0);
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.method === "DELETE").url).toBe("/api/plugins/pantry/devices/dev-1");
});

for (const theme of ["noyau", "light"]) {
  for (const width of [1280, 390]) {
    for (const lang of ["fr", "en"]) {
      test(`plugin devices UI audit: ${theme} ${width}px ${lang}`, async ({ page }, info) => {
        await open(page, { width, lang, theme });
        const section = page.locator('[data-plugin-devices="pantry"]');
        await expect(section.locator("li")).toHaveCount(1);
        await section.locator("header button").click();
        await section.locator("form input").fill("Kitchen");
        await section.locator("form button[type=submit]").click();
        await expect(section.getByRole("status")).toContainText(TOKEN);
        expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
        await page.screenshot({ path: info.outputPath(`devices-${theme}-${width}-${lang}.png`), fullPage: true });
      });
    }
  }
}
