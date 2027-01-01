// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
});

const lastCall = (page, method) => page.evaluate((wanted) => window.apiCalls.filter((call) => call.method === wanted).at(-1), method);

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
