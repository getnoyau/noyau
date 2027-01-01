// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

async function openMemory(page, { width = 1280, theme = "noyau", project = "Orbit" } = {}) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedDemo(page, { lang: "en", theme });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".pw-card-open", { hasText: project }).first().click();
  await page.locator(".pw-tabs button").nth(2).click();
  await expect(page.locator(".nypm")).toBeVisible();
  return page.locator(".nypm");
}

test("a proposal reaches the facts only once accepted, and a fact can be confirmed, archived and restored", async ({ page }) => {
  const view = await openMemory(page);
  const decisions = view.getByRole("region", { name: "Decisions" });
  await expect(decisions).not.toContainText("first name");
  await view.getByRole("button", { name: "Accept" }).click();
  await expect(decisions).toContainText("first name");
  await expect(view.getByRole("region", { name: "Proposed from your old notes" })).toHaveCount(0);

  const toCheck = view.getByRole("region", { name: "To check" });
  await expect(toCheck).toContainText("emails/receipt-v1.html no longer exists.");
  await toCheck.getByRole("listitem").filter({ hasText: "receipt-v1.html" }).getByRole("button", { name: "Still true" }).click();
  await expect(toCheck.getByRole("listitem")).toHaveCount(1);
  await toCheck.getByRole("button", { name: "Still true" }).click();
  await expect(view.getByRole("region", { name: "To check" })).toHaveCount(0);
  await expect(view.getByRole("region", { name: "Current state" })).toContainText("Twelve customers");

  const howto = view.getByRole("region", { name: "How to" });
  await howto.getByRole("button", { name: "Archive" }).click();
  await expect(howto).toHaveCount(0);
  await view.locator(".nypm-archive summary").click();
  await view.locator(".nypm-archive").getByRole("button", { name: "Restore" }).click();
  await expect(howto).toContainText("copy-db.sh");
});
