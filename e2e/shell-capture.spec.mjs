// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi, profile } from "./helpers/shell-fixtures.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedDemo, seedStorage } from "./helpers/storage.mjs";

// Shell screenshots to compare before/after: SHELL_CAPTURE=<dossier> npx playwright test shell-capture
const dir = process.env.SHELL_CAPTURE;
const tag = process.env.SHELL_CAPTURE_TAG || "capture";
// SHELL_CAPTURE_DEMO=1: fictional demo-mode data (Atlas, Orbit...) instead of fixtures.
const demo = process.env.SHELL_CAPTURE_DEMO === "1";
test.skip(!dir, "captures only on demand");
test.use({ serviceWorkers: "block", locale: "fr-FR" });

const sizes = [["bureau", 1440, 900], ["telephone", 390, 844]];
for (const [label, width, height] of sizes) {
  for (const theme of (process.env.SHELL_CAPTURE_THEMES || "noyau,light,moving-castle").split(",")) test(`capture ${label} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    if (demo) await seedDemo(page, { lang: null, theme });
    else {
      await seedStorage(page, { lang: null, theme });
      await mockApi(page, { profile: { ...profile, theme } });
    }
    const shot = (name) => page.screenshot({ path: `${dir}/${tag}-${label}-${theme}-${name}.png` });
    const settle = async () => {
      await expect(page.locator(".content")).toBeVisible();
      await waitForAnimations(page);
    };
    await page.goto("/");
    await settle();
    await shot("accueil");
    if (width < 800) {
      await page.locator('.workspace-dock [data-tab="space"]').click();
      await waitForAnimations(page);
      await shot("menu");
      await page.keyboard.press("Escape");
      await page.goto("/");
    }
    await page.keyboard.press("Control+k");
    await expect(page.locator(".palette-backdrop > *")).toBeVisible();
    await waitForAnimations(page);
    await shot("palette");
    await page.goto("/?view=settings");
    await settle();
    await shot("reglages");
    for (const view of ["projects", "todos"]) {
      await page.goto(`/?view=${view}`);
      await settle();
      await shot(view);
    }
  });
}
