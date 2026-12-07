// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`composer: branch chip above, context ring in the action row (${width}px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 760 ? 844 : 860 });
    await seedDemo(page, { theme });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await page.locator(".terminal-identity").waitFor();
    const bottom = page.locator(".agent-chat-bottom");
    const chip = bottom.locator(".agent-chat-branch-chip");
    await expect(chip).toBeVisible();
    await expect(chip.locator("code")).not.toBeEmpty();
    // The phone composer stays a one-line pill until it is used.
    if (width < 760) await bottom.getByLabel("Message à l’agent").click();
    const ring = bottom.locator(".agent-chat-actions .context-control.compact");
    await expect(ring).toBeVisible();
    await expect(ring.getByRole("button")).toHaveAttribute("aria-label", /Contexte : \d+ % restant/);
    // The chip sits right above the composer, the ring before send.
    const chipBox = await chip.boundingBox();
    const formBox = await bottom.locator(".agent-chat-compose").boundingBox();
    expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(formBox.y + 1);
    await page.screenshot({ path: shotPath(`composer-row-${width}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-chat-bottom" })).toEqual([]);
    // Its menu opens upward and stays on screen.
    await ring.getByRole("button").click();
    const menu = page.locator(".context-control-floating .context-control-menu");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    // Drawn above the composer, never clipped by its row nor covered by the textarea.
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".context-control-floating") !== null, { x: box.x + box.width / 2, y: box.y + box.height - 3 });
    expect(hit).toBe(true);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // The chip opens the Git drawer.
    await page.keyboard.press("Escape");
    await chip.click();
    await expect(page.locator(".git-panel")).toBeVisible();
  });
}
