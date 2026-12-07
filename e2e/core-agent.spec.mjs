// SPDX-License-Identifier: AGPL-3.0-only
// Core Noyau agent: alone above every list, premium row, and starters in its conversation after a long silence.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

test.use({ serviceWorkers: "block" });

for (const theme of ["noyau", "light"]) {
  test.describe(`desktop ${theme}`, () => {
    test.use({ viewport: { width: 1280, height: 800 } });
    test("core agent tops the sidebar and offers starters", async ({ page }) => {
      await seedDemo(page, { theme });
      await page.goto("/?demo=1&session=demo-noyau");
      const first = page.locator(".ny-agent-nav .ny-thread-row").first();
      await expect(first).toHaveClass(/is-core/);
      await expect(first.locator(".mark")).toBeVisible();
      // Always on top already: no pin action in its menu.
      await first.click({ button: "right" });
      const menu = page.locator(".ny-thread-menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /^(Pin|Épingler|Unpin|Désépingler)/ })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      const starters = page.locator(".core-starters");
      await expect(starters).toBeVisible();
      await waitForAnimations(page);
      expect(await auditUi(page, { scope: ".lane-core" })).toEqual([]);
      expect(await auditUi(page, { scope: ".core-starters" })).toEqual([]);
      await page.screenshot({ path: `.data/e2e-results/core-agent-desktop-${theme}.png` });
      await starters.locator('[data-starter="plugin"]').click();
      await expect(page.locator(".agent-chat-compose textarea")).toHaveValue(/plugin/i);
      await expect(starters).toHaveCount(0);
    });
  });

  test.describe(`phone ${theme}`, () => {
    test.use(PHONE);
    test("core agent tops the thread list and offers starters", async ({ page }) => {
      await seedDemo(page, { theme });
      await page.goto("/?demo=1");
      await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
      const first = page.locator(".ny-m-list .ny-m-thread").first();
      await expect(first).toHaveClass(/is-core/);
      await expect(first.locator(".mark")).toBeVisible();
      // Never pinned; its engine logo stays beside the status line.
      await expect(first.locator(".ny-m-pin")).toHaveCount(0);
      await expect(first.locator(".ny-m-thread-engine")).toBeVisible();
      await waitForAnimations(page);
      expect(await auditUi(page, { scope: ".ny-m-group-core", touchMin: 40 })).toEqual([]);
      await page.screenshot({ path: `.data/e2e-results/core-agent-phone-list-${theme}.png` });
      await first.click();
      const starters = page.locator(".core-starters");
      await expect(starters).toBeVisible();
      await waitForAnimations(page);
      expect(await auditUi(page, { scope: ".core-starters", touchMin: 40 })).toEqual([]);
      await page.screenshot({ path: `.data/e2e-results/core-agent-phone-${theme}.png` });
    });
  });
}
