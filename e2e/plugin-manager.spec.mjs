// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
});

const lastCall = (page, method) => page.evaluate((wanted) => window.apiCalls.filter((call) => call.method === wanted).at(-1), method);

test("plugin catalog: installed cards toggle live with a toast, search and type filters", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const manager = page.getByTestId("plugin-manager");
  const nav = page.getByTestId("nav");
  await expect(manager).toContainText("2 of 3 installed plugins active · 1 update(s) available");
  await expect(manager.getByRole("tab", { name: /Installed/ })).toHaveAttribute("aria-selected", "true");
  const budget = manager.locator('[data-plugin="noyau-budget"]');
  await expect(budget).toContainText("Signed");
  await expect(budget).toContainText("1.1.0 available");
  await expect(manager.locator('[data-plugin="noyau-calendar"]')).toContainText("Built-in");

  const groceries = manager.locator('[data-plugin="noyau-groceries"]');
  await expect(groceries).toContainText("Agent tool");
  await groceries.getByRole("switch", { name: "Turn on Groceries" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Groceries turned on" })).toContainText("Live now, no restart needed.");
  await expect(nav.getByRole("link")).toHaveText(["Calendar", "Groceries", "Budget"]);
  expect(await lastCall(page, "PATCH")).toEqual({ url: "/api/plugins/noyau-groceries", method: "PATCH", body: { enabled: true } });

  await manager.getByRole("searchbox", { name: "Search plugins" }).fill("budget");
  await expect(manager.locator("[data-plugin]")).toHaveCount(1);
  await manager.getByRole("searchbox", { name: "Search plugins" }).fill("");
  await manager.getByRole("button", { name: "Agent tool", exact: true }).click();
  await expect(manager.locator("[data-plugin]")).toHaveCount(1);
  await manager.getByRole("button", { name: "Widget", exact: true }).click();
  await expect(manager.locator("[data-plugin]")).toHaveCount(1);
  await manager.getByRole("button", { name: "All", exact: true }).click();
  await expect(manager.locator("[data-plugin]")).toHaveCount(3);
});

test("plugin catalog: detail drawer explains permissions, restricts and uninstalls", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const manager = page.getByTestId("plugin-manager");
  await manager.getByRole("button", { name: "Details of Calendar" }).click();
  const drawer = page.getByRole("dialog", { name: "Calendar" });
  await expect(drawer).toContainText("Read tasks");
  await expect(drawer).toContainText("What it adds");
  await expect(drawer).toContainText("Calendar today");
  await drawer.getByRole("button", { name: "Availability of Calendar" }).click();
  await page.getByRole("option", { name: "Administrators" }).click();
  expect(await lastCall(page, "PATCH")).toEqual({ url: "/api/plugins/noyau-calendar", method: "PATCH", body: { availability: "admins" } });
  await drawer.getByRole("button", { name: "Uninstall" }).click();
  await drawer.getByRole("button", { name: "Confirm uninstall" }).click();
  await expect(page.getByTestId("nav").getByRole("link")).toHaveText(["Budget"]);
  await expect(drawer.getByRole("button", { name: "Reinstall" })).toBeVisible();
  await drawer.getByRole("button", { name: "Reinstall" }).click();
  const confirm = page.getByRole("dialog", { name: "Install Calendar" });
  const install = confirm.getByRole("button", { name: "Install", exact: true });
  await expect(install).toBeDisabled();
  await confirm.getByLabel("I grant these permissions").check();
  await install.click();
  await expect(page.getByRole("status").filter({ hasText: "Calendar installed" })).toBeVisible();
  expect((await page.evaluate(() => window.apiCalls)).find((call) => call.url.endsWith("/noyau-calendar/install")).body).toEqual({ acceptedPermissions: ["todos:read", "projects:read"] });
});

test("plugin catalog: one-click install and update from the signed registry", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const manager = page.getByTestId("plugin-manager");
  await manager.getByRole("tab", { name: /Catalog/ }).click();
  const weather = manager.locator('[data-plugin="noyau-weather"]');
  await expect(weather).toContainText("Signed");
  // Type chips and icon come from the signed index, before anything is installed.
  await expect(weather.locator(".nyplug-chip")).toContainText(["Signed", "2.0.0", "Widget", "Agent tool"]);
  await expect(weather.locator(".nyplug-icon i")).toHaveCount(1);
  await manager.getByRole("button", { name: "Background", exact: true }).click();
  await expect(manager.locator("[data-plugin]")).toHaveCount(1);
  await expect(manager.locator('[data-plugin="noyau-budget"]')).toBeVisible();
  await manager.getByRole("button", { name: "All", exact: true }).click();
  await weather.getByRole("button", { name: "Install Weather" }).click();
  const confirm = page.getByRole("dialog", { name: "Install Weather" });
  await expect(confirm).toContainText("Access api.open-meteo.com");
  await expect(confirm).toContainText("forecast");
  await confirm.getByLabel("I grant these permissions").check();
  await confirm.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Weather installed" })).toBeVisible();
  await expect(weather).toContainText("Installed");
  expect(await lastCall(page, "POST")).toEqual({ url: "/api/plugins/install/confirm", method: "POST", body: { token: "t-noyau-weather", acceptedPermissions: ["network:api.open-meteo.com"] } });

  await manager.locator('[data-plugin="noyau-budget"]').getByRole("button", { name: "Details of Budget" }).click();
  const drawer = page.getByRole("dialog", { name: "Budget" });
  await expect(drawer).toContainText("Version history");
  await drawer.getByRole("button", { name: "Update to 1.1.0" }).click();
  const update = page.getByRole("dialog", { name: "Update Budget" });
  await expect(update).toContainText("replaces version 1.0.0");
  await expect(update.locator(".nyplug-new")).toHaveCount(1);
  await update.getByLabel("I grant these permissions").check();
  await update.getByRole("button", { name: "Update", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Budget updated" })).toBeVisible();
  await manager.getByRole("tab", { name: /Installed/ }).click();
  await expect(manager).not.toContainText("update(s) available");
});

test("plugin catalog: loading skeleton and catalog error state", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html?registry=slow");
  const manager = page.getByTestId("plugin-manager");
  await manager.getByRole("tab", { name: /Catalog/ }).click();
  await expect(manager.locator(".nyplug-grid[aria-busy=true]")).toBeVisible();
  await page.goto("/e2e/plugin-manager.html?registry=fail");
  await page.getByTestId("plugin-manager").getByRole("tab", { name: /Catalog/ }).click();
  await expect(page.getByRole("alert")).toContainText("Plugin catalog unavailable (502).");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

test("agents managing catalogue plugins: off by default, turned on by the person, back off when the save fails", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const setting = page.getByRole("switch", { name: "Let my agents manage catalogue plugins" });
  await expect(setting).toHaveAttribute("aria-checked", "false");
  await setting.click();
  await expect(setting).toHaveAttribute("aria-checked", "true");
  expect(await lastCall(page, "PUT")).toEqual({ url: "/api/plugins/agent-access", method: "PUT", body: { enabled: true } });
  await page.goto("/e2e/plugin-manager.html?agents=fail");
  await setting.click();
  await expect(page.getByRole("alert")).toHaveText("The setting could not be saved.");
  await expect(setting).toHaveAttribute("aria-checked", "false");
});

test("plugin updates: one click from the installed card, and automatic updates off until turned on", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  const manager = page.getByTestId("plugin-manager");
  const setting = page.getByRole("switch", { name: "Update plugins automatically" });
  await expect(setting).toHaveAttribute("aria-checked", "false");
  await setting.click();
  await expect(setting).toHaveAttribute("aria-checked", "true");
  expect(await lastCall(page, "PUT")).toEqual({ url: "/api/plugins/updates", method: "PUT", body: { automatic: true } });

  await expect(manager.locator('[data-plugin="noyau-calendar"]').getByRole("button", { name: "Update Calendar" })).toHaveCount(0);
  await manager.getByRole("button", { name: "Update Budget" }).click();
  const update = page.getByRole("dialog", { name: "Update Budget" });
  await expect(update).toContainText("replaces version 1.0.0");
  await update.getByLabel("I grant these permissions").check();
  await update.getByRole("button", { name: "Update", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Budget updated" })).toBeVisible();
  await expect(manager.getByRole("button", { name: "Update Budget" })).toHaveCount(0);
});

test("plugin catalog: turn off a plugin's AI without uninstalling it", async ({ page }) => {
  await page.goto("/e2e/plugin-manager.html");
  await page.getByTestId("plugin-manager").getByRole("button", { name: "Details of Groceries" }).click();
  const drawer = page.getByRole("dialog", { name: "Groceries" });
  const ai = drawer.getByRole("switch", { name: /AI/ });
  await expect(ai).toHaveAttribute("aria-checked", "true");
  await ai.click();
  await expect(ai).toHaveAttribute("aria-checked", "false");
  expect(await lastCall(page, "PATCH")).toEqual({ url: "/api/plugins/noyau-groceries", method: "PATCH", body: { ai: false } });
});

for (const theme of ["noyau", "light"]) {
  for (const width of [1280, 390]) {
    test(`plugin catalog: audit of grid, catalog and drawer, ${theme} ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
      await page.goto(`/e2e/plugin-manager.html?theme=${theme}`);
      const manager = page.getByTestId("plugin-manager");
      await expect(manager.locator("[data-plugin]")).toHaveCount(3);
      expect(await auditUi(page, { scope: '[data-testid="plugin-manager"]' })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`plugin-installed-${theme}-${width}.png`), fullPage: true });
      await manager.getByRole("tab", { name: /Catalog/ }).click();
      await expect(manager.locator('[data-plugin="noyau-weather"]')).toBeVisible();
      expect(await auditUi(page, { scope: '[data-testid="plugin-manager"]' })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`plugin-catalog-${theme}-${width}.png`), fullPage: true });
      await manager.getByRole("button", { name: "Details of Budget" }).click();
      await expect(page.getByRole("dialog", { name: "Budget" })).toContainText("Version history");
      await page.waitForTimeout(300);
      expect(await auditUi(page, { scope: ".nyplug-detail" })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`plugin-detail-${theme}-${width}.png`) });
    });
  }
}
