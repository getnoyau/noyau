// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
test.beforeEach(async ({ page }) => { await seedStorage(page); });
test("mobile switches within project with horizontally scrollable agent list", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await page.goto("/e2e/agent-switcher.html");
  const nav = page.getByRole("navigation", { name: "Agents du projet" }); await expect(nav).toBeVisible();
  await expect(nav.getByRole("button", { name: "Autre projet" })).toHaveCount(0);
  expect((await nav.getByRole("button").allTextContents()).slice(0, 3)).toEqual(["Agent 8", "Agent 2", "Agent 0"]);
  expect(await nav.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  await nav.getByRole("button", { name: "Agent 8" }).click(); await expect(page.getByText("Ouvert : Agent 8")).toBeVisible();
  await expect(nav.getByRole("button", { name: "Agent 8" })).toHaveAttribute("aria-current", "page");
});
