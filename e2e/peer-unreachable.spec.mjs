// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const width of [1280, 700, 390]) {
  test(`the other machines card says why it could not load and can try again, ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/e2e/peer-unreachable.html");
    const card = page.locator(".ny-backup-card");
    await expect(card.getByRole("alert")).toHaveText("Le serveur n'a pas répondu.");
    expect(await auditUi(page, { scope: ".ny-backup-card" })).toEqual([]);
    await page.screenshot({ path: info.outputPath(`peer-unreachable-${width}.png`) });
    await card.getByRole("button", { name: "Réessayer" }).click();
    await expect(card.getByRole("alert")).toHaveCount(0);
    await expect(card.getByRole("button").first()).toBeVisible();
  });
}
