// SPDX-License-Identifier: AGPL-3.0-only
// Phone thread list: the engine logo (Claude, Codex…) stays visible when the avatar shows the project logo.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PHONE } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
test.use({ serviceWorkers: "block", ...PHONE });
for (const theme of ["noyau", "light"]) test(`engine logo phone ${theme}`, async ({ page }) => {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1");
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
  await expect.poll(() => page.locator(".ny-m-thread-engine").count()).toBeGreaterThan(0);
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".ny-m-threads", touchMin: 40 })).toEqual([]);
});
