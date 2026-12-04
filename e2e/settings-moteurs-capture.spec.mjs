// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { isPhoneWidth, newContextFor } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Captures of Settings > Accounts and engines in demo mode: SETTINGS_CAPTURE=<dir> [SETTINGS_CAPTURE_TAG=apres] npx playwright test settings-moteurs-capture
const dir = process.env.SETTINGS_CAPTURE;
const tag = process.env.SETTINGS_CAPTURE_TAG || "apres";
test.skip(!dir, "captures only on request");
test.use({ serviceWorkers: "block" });

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`accounts and engines ${theme} ${width}`, async ({ browser }) => {
    const phone = isPhoneWidth(width);
    const context = await newContextFor(browser, width);
    await seedDemo(context, { theme });
    const page = await context.newPage();
    await page.goto("/?demo=1&view=settings&section=moteurs");
    const scope = page.locator(phone ? ".ny-m-settings-page" : "#reglages-moteurs");
    await expect(scope).toBeVisible({ timeout: 15_000 });
    await waitForAnimations(page);
    const name = `moteurs-${tag}-${theme === "noyau" ? "sombre" : "clair"}-${width}`;
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    if (!phone) await scope.screenshot({ path: `${dir}/${name}-section.png` });
    await context.close();
  });
}
