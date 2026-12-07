// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

async function open(page, { width, theme }) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 860 });
  await seedDemo(page, { theme });
  await page.goto("/?demo=1&view=multichat");
  await page.locator(".multichat-agents").waitFor();
}

const agentButton = (page, index) => page.locator(".multichat-agents button").nth(index);

for (const theme of ["noyau", "light"]) {
  test(`desktop grid: place, drag, resize, persist, talk (1280px, ${theme})`, async ({ page }) => {
    await open(page, { width: 1280, theme });
    const grid = page.locator(".multichat-grid");
    await expect(grid.locator(".multichat-slot")).toHaveCount(4);
    // Agents are grouped by project, each group with its colour dot.
    await expect(page.locator(".multichat-group h3 i").first()).toBeVisible();

    await agentButton(page, 0).click();
    await agentButton(page, 1).click();
    await expect(grid.locator(".multichat-cell")).toHaveCount(2);
    // Drag a third agent into the last slot.
    // Synthetic HTML5 drag: Playwright's mouse drag does not carry custom dataTransfer types reliably.
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await page.locator(".multichat-agents li").nth(2).dispatchEvent("dragstart", { dataTransfer });
    const slot = grid.locator(".multichat-slot").last();
    await slot.dispatchEvent("dragover", { dataTransfer });
    await expect(slot).toHaveClass(/is-over/);
    await slot.dispatchEvent("drop", { dataTransfer });
    await expect(grid.locator(".multichat-cell")).toHaveCount(3);
    await expect(grid.locator(".multichat-slot-wrap").last()).toBeVisible();
    await expect(grid.locator(".multichat-cell .agent-conversation.is-cell")).toHaveCount(3);
    // Cells never carry the side panel.
    await expect(grid.locator(".agent-workbench")).toHaveCount(0);
    await page.screenshot({ path: shotPath(`multichat-2x2-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);

    await page.getByRole("button", { name: "3×3" }).click();
    await expect(grid.locator(".multichat-slot")).toHaveCount(6);
    await page.getByRole("button", { name: "1×2" }).click();
    await expect(grid.locator(".multichat-cell")).toHaveCount(2);

    // Remembered across reloads.
    await page.reload();
    await expect(page.getByRole("button", { name: "1×2" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(2);

    // A message sent from a cell reaches that agent.
    const first = page.locator(".multichat-cell").first();
    await first.getByLabel("Message à l’agent").fill("Point rapide ?");
    await first.getByLabel("Message à l’agent").press("Enter");
    await expect(first.getByText("Point rapide ?")).toBeVisible();
    await expect(first.getByText("Bien reçu.", { exact: false })).toBeVisible({ timeout: 8000 });

    // Enlarge one cell, then back to the grid.
    await first.getByRole("button", { name: "Agrandir" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(1);
    await page.screenshot({ path: shotPath(`multichat-expanded-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);
    await page.getByRole("button", { name: "Revenir à la grille" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(2);

    await page.getByRole("button", { name: "Vider la grille" }).click();
    await expect(page.locator(".multichat-grid .multichat-cell")).toHaveCount(0);
  });

  test(`phone: agents strip and a swipe between conversations (390px, ${theme})`, async ({ page }) => {
    await open(page, { width: 390, theme });
    await expect(page.locator(".multichat-empty")).toBeVisible();
    await agentButton(page, 0).click();
    await agentButton(page, 1).click();
    const swipe = page.locator(".multichat-swipe");
    await expect(swipe.locator(".multichat-cell")).toHaveCount(2);
    // One conversation per screen width; the next one is a swipe away.
    await expect(swipe.locator(".ny-loading:not(.is-done)")).toHaveCount(0);
    // Loading a conversation never scrolls the swipe away from the first one.
    expect(await swipe.evaluate((el) => el.scrollLeft)).toBe(0);
    const [a, b] = await swipe.locator(".multichat-cell").evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().left));
    expect(b - a).toBeGreaterThan(300);
    await page.screenshot({ path: shotPath(`multichat-390-${theme}.png`) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);
    await swipe.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
    await expect.poll(() => swipe.locator(".multichat-cell").nth(1).evaluate((cell) => Math.round(cell.getBoundingClientRect().left))).toBeLessThan(20);
  });
}
