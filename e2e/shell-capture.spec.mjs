// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi } from "./shell-fixtures.mjs";

// Captures de la coquille pour comparer avant/après : SHELL_CAPTURE=<dossier> npx playwright test shell-capture
const dir = process.env.SHELL_CAPTURE;
const tag = process.env.SHELL_CAPTURE_TAG || "capture";
// SHELL_CAPTURE_DEMO=1 : données fictives du mode démonstration (Atlas, Orbit…) au lieu des fixtures.
const demo = process.env.SHELL_CAPTURE_DEMO === "1";
test.skip(!dir, "captures seulement sur demande");
test.use({ serviceWorkers: "block", locale: "fr-FR" });

const sizes = [["bureau", 1440, 900], ["telephone", 390, 844]];
for (const [label, width, height] of sizes) {
  for (const theme of (process.env.SHELL_CAPTURE_THEMES || "noyau,light,moving-castle").split(",")) test(`capture ${label} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((value) => localStorage.setItem("noyau:theme", value), theme);
    if (demo) await page.addInitScript((value) => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); }, theme);
    else await mockApi(page, { profile: { id: "owner", name: "Alex", theme, primary: true, hasPassword: true } });
    const shot = (name) => page.screenshot({ path: `${dir}/${tag}-${label}-${theme}-${name}.png` });
    await page.goto("/");
    await expect(page.locator(".content")).toBeVisible();
    await page.waitForTimeout(600);
    await shot("accueil");
    if (width < 800) {
      await page.locator(".workspace-dock button").nth(2).click();
      await page.waitForTimeout(400);
      await shot("menu");
      await page.keyboard.press("Escape");
      await page.goto("/");
    }
    await page.keyboard.press("Control+k");
    await page.waitForTimeout(300);
    await shot("palette");
    await page.goto("/?view=settings");
    await page.waitForTimeout(600);
    await shot("reglages");
    for (const view of ["projects", "todos"]) {
      await page.goto(`/?view=${view}`);
      await page.waitForTimeout(600);
      await shot(view);
    }
  });
}
