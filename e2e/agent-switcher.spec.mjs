// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page); });

test("mobile switches within project with horizontally scrollable agent chips", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 }); await page.goto("/e2e/agent-switcher.html");
  const nav = page.getByRole("navigation", { name: "Agents du projet" }); await expect(nav).toBeVisible();
  await expect(nav.getByRole("button", { name: "Autre projet" })).toHaveCount(0);
  expect((await nav.locator(".agent-chip-name").allTextContents()).slice(0, 3)).toEqual(["Agent 8", "Agent 2", "Agent 0"]);
  expect(await nav.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  await nav.getByRole("button", { name: "Agent 8" }).click(); await expect(page.getByText("Ouvert : Agent 8")).toBeVisible();
  await expect(nav.getByRole("button", { name: "Agent 8" })).toHaveAttribute("aria-current", "page");
});

test("chips show live status and Alt+Shift+arrows cycle agents", async ({ page }) => {
  await page.goto("/e2e/agent-switcher.html");
  const nav = page.getByRole("navigation", { name: "Agents du projet" });
  // Calm states show the dot (and elapsed time) only; the word stays in the accessible name and tooltip.
  const working = nav.getByRole("button", { name: "Agent 2" });
  await expect(working.locator(".agent-chip-status")).toHaveText("4 min");
  await expect(working).toHaveAccessibleName(/Agent 2\s*en cours\s*4 min/);
  await expect(working).toHaveAttribute("title", "Agent 2 · en cours · 4 min");
  await expect(nav.getByRole("button", { name: "Agent 1" }).locator(".agent-chip-status")).toHaveText("vous attend");
  const done = nav.getByRole("button", { name: "Agent 0" });
  await expect(done.locator(".agent-chip-status")).toHaveCount(0);
  await expect(done).toHaveAccessibleName(/Agent 0\s*fini/);
  await expect(done).toHaveAttribute("title", "Agent 0 · fini");
  await page.keyboard.press("Alt+Shift+ArrowRight"); await expect(page.getByText("Ouvert : Agent 1")).toBeVisible();
  await page.keyboard.press("Alt+Shift+ArrowLeft"); await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(page.getByText("Ouvert : Agent 2")).toBeVisible();
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`switcher in the app passes the UI audit (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 860 });
    await seedStorage(page, { demo: true, theme, demoTheme: theme, tourSeen: true });
    await page.goto("/?demo=1&session=demo-atlas-checkout", { timeout: 60_000 });
    const nav = page.locator(".terminal-page .terminal-agent-switcher");
    await expect(nav).toBeVisible({ timeout: 30_000 });
    await expect(nav.locator(".agent-chip")).toHaveCount(3);
    expect(await auditUi(page, { scope: ".terminal-switcher-row" })).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`switcher-${width}-${theme}.png`) });
  });
}
