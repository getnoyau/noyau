// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
});

test("member catalog: available first, trust and type chips, ask for a plugin, filter by type", async ({ page }) => {
  await page.goto("/e2e/plugin-member-catalog.html");
  const catalog = page.getByTestId("plugin-catalog");
  await expect(catalog).toContainText("2 available to you · 2 on request");
  await expect(catalog.locator("[data-plugin]")).toHaveCount(4);
  expect(await catalog.locator("[data-plugin]").evaluateAll((cards) => cards.map((card) => card.dataset.plugin))).toEqual(["noyau-calendar", "standup", "noyau-budget", "noyau-groceries"]);
  const calendar = catalog.locator('[data-plugin="noyau-calendar"]');
  await expect(calendar.locator(".nyplug-chip")).toContainText(["Available", "Built-in", "2.0.0", "View", "Agent tool"]);
  await expect(calendar.locator(".nyplug-icon i")).toHaveCount(1);
  await expect(catalog.locator('[data-plugin="standup"]')).toContainText("Unverified");
  await expect(catalog.locator('[data-plugin="noyau-budget"]')).toContainText("Signed");
  await expect(catalog.locator('[data-plugin="noyau-budget"]')).toContainText("Requested");

  const groceries = catalog.locator('[data-plugin="noyau-groceries"]');
  await groceries.getByRole("button", { name: "Request Groceries" }).click();
  await expect(groceries.getByText("Requested")).toBeVisible();
  expect(await page.evaluate(() => window.apiCalls.filter((call) => call.method === "POST"))).toEqual([{ url: "/api/plugins/noyau-groceries/request", method: "POST" }]);

  await catalog.getByRole("button", { name: "Widget", exact: true }).click();
  await expect(catalog.locator("[data-plugin]")).toHaveCount(1);
  await expect(catalog.locator('[data-plugin="standup"]')).toBeVisible();
});

test("member catalog: loading, empty and error states", async ({ page }) => {
  await page.goto("/e2e/plugin-member-catalog.html?state=slow");
  await expect(page.getByTestId("plugin-catalog").locator('.nyplug-grid[aria-busy="true"]')).toBeVisible();
  await page.goto("/e2e/plugin-member-catalog.html?state=empty");
  await expect(page.getByTestId("plugin-catalog")).toContainText("No plugins installed on this instance.");
  expect(await auditUi(page, { scope: '[data-testid="plugin-catalog"]' })).toEqual([]);
  await page.goto("/e2e/plugin-member-catalog.html?state=fail");
  await expect(page.getByRole("alert")).toContainText("Plugins unavailable (502).");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

for (const theme of ["noyau", "light"]) {
  for (const width of [1280, 390]) {
    test(`member catalog: audit, ${theme} ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/e2e/plugin-member-catalog.html?theme=${theme}`);
      await expect(page.getByTestId("plugin-catalog").locator("[data-plugin]")).toHaveCount(4);
      expect(await auditUi(page, { scope: '[data-testid="plugin-catalog"]' })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`plugin-member-${theme}-${width}.png`), fullPage: true });
    });
  }
}
