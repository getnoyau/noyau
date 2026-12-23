// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

for (const [name, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`${name}: the mission board shows its goal, its progress and the proof of each step`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedStorage(page, { lang: "en" });
    await page.goto("/e2e/mission-progress.html");

    await expect(page.getByTestId("quota-forecast")).toContainText("3 agents usually use 9 to 24% of your weekly Claude limit");
    expect(await auditUi(page, { scope: ".quota-forecast" })).toEqual([]);

    await page.getByRole("button", { name: "Open board" }).click();
    const board = page.getByRole("dialog", { name: "Mission · CSV export" });
    await expect(board).toContainText("Let customers export their orders.");
    await expect(board).toContainText("1/5 steps");
    await expect(board.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    const done = board.locator(".nyms-step.is-done");
    await expect(done).toContainText("e2e/orders-export.spec.mjs");
    await expect(done).toContainText("4f9c2a1e");
    await expect(done.getByRole("link", { name: "Open" })).toHaveAttribute("href", "https://example.com/export.png");
    await expect(board.locator(".nyms-step.is-blocked")).toContainText("Waiting for the locale decision");
    await expect(board.locator(".nyms-step.is-review")).toContainText("In review");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyms-board" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  });
}
