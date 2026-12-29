// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const width of [1280, 700, 390]) {
  test(`the comment log stops offering more once it shows all the server can send, ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/e2e/comment-log.html");
    const log = page.getByTestId("comment-log");
    const more = log.getByRole("button", { name: "Afficher plus" });
    await expect(log.getByRole("listitem")).toHaveCount(10);
    expect(await auditUi(page, { scope: '[data-testid="comment-log"]' })).toEqual([]);
    for (let shown = 30; shown <= 90; shown += 20) {
      await more.click();
      await expect(log.getByRole("listitem")).toHaveCount(shown);
    }
    await more.click();
    await expect(log.getByRole("listitem")).toHaveCount(100);
    await expect(more).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`comment-log-${width}.png`) });
  });
}
