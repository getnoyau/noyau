// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Captures du README sur les données de démonstration : README_CAPTURE=docs/screenshots npx playwright test readme-capture
const dir = process.env.README_CAPTURE;
const theme = process.env.README_CAPTURE_THEME || "noyau";
test.skip(!dir, "captures seulement sur demande");
// Le README est en anglais : interface et données de démo en anglais.
test.use({ serviceWorkers: "block", locale: "en-US" });

async function open(page, width, height, path = "/") {
  await page.setViewportSize({ width, height });
  await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); localStorage.setItem("noyau:theme", value); }, theme);
  await page.goto(path);
  await expect(page.locator(".content")).toBeVisible();
  await page.waitForTimeout(800);
}

test("captures README", async ({ page }) => {
  const shot = (name) => page.screenshot({ path: `${dir}/${name}${theme === "noyau" ? "" : `-${theme}`}.png` });
  await open(page, 1600, 1000);
  await shot("dashboard");
  // Le fil de démonstration : bascule de compte au quota, passage à Codex, mémoire commune.
  await page.goto("/?session=demo-helix-api");
  await page.waitForTimeout(1500);
  await shot("conversation");
  for (const [view, name] of [["projects", "projects"], ["todos", "tasks"], ["settings", "settings"]]) {
    await page.goto(`/?view=${view}`);
    await page.waitForTimeout(900);
    await shot(name);
  }
  await page.goto("/");
  await page.waitForTimeout(600);
  await page.locator(".ny-sidebar .ny-group-head").filter({ hasText: "Atlas" }).first().hover();
  await page.locator(".ny-sidebar").getByRole("button", { name: "Map Atlas" }).click();
  await page.waitForTimeout(1200);
  await shot("agent-map");
});

test("bannière README", async ({ page }) => {
  await open(page, 1280, 640);
  await page.screenshot({ path: `${dir}/banner${theme === "noyau" ? "" : `-${theme}`}.png` });
});
