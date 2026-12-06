// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { WIDE_VIEWPORT } from "./helpers/devices.mjs";
import { auditUi } from "./ui-audit.mjs";

test("desktop: a Codex reset is a badge beside the plan and can be used from Noyau", async ({ page }) => {
  await page.setViewportSize(WIDE_VIEWPORT);
  await page.goto("/?demo=1");
  const row = page.locator(".quota-board-row.quota-board-codex").first();
  const chip = row.locator(".quota-board-name .limit-reset-chip.is-compact");
  await expect(chip).toHaveText("1");
  await expect(chip).toHaveAttribute("title", /1 reset/);
  // No line of its own: the Codex row is as tall as a row without a reset.
  const heights = await page.locator(".quota-board-row").evaluateAll((rows) => rows.map((node) => Math.round(node.getBoundingClientRect().height)));
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  expect(await auditUi(page, { scope: ".quota-board" })).toEqual([]);
  await chip.click();
  const dialog = page.getByRole("dialog", { name: "Resets de limite Codex" });
  await expect(dialog.getByRole("link", { name: "Voir sur ChatGPT" })).toHaveAttribute("href", /chatgpt\.com\/codex/);
  await dialog.getByRole("button", { name: "Utiliser maintenant" }).click();
  await expect(dialog.getByRole("status")).toHaveText(/remises à zéro/);
  await dialog.getByRole("button", { name: "Fermer" }).first().click();
  await expect(chip).toHaveCount(0);
});
