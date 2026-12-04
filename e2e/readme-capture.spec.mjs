// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedDemo } from "./helpers/storage.mjs";

// README screenshots on the demo data: README_CAPTURE=docs/screenshots npx playwright test readme-capture
const dir = process.env.README_CAPTURE;
const theme = process.env.README_CAPTURE_THEME || "noyau";
test.skip(!dir, "captures only on demand");
// The README is in English: English UI and demo data.
test.use({ serviceWorkers: "block", locale: "en-US" });

async function open(page, width, height, path = "/") {
  await page.setViewportSize({ width, height });
  await seedDemo(page, { theme, lang: "en" });
  await page.goto(path);
  await settle(page);
}

async function settle(page) {
  await expect(page.locator(".content")).toBeVisible();
  await waitForAnimations(page);
}

test("captures README", async ({ page }) => {
  const shot = (name) => page.screenshot({ path: `${dir}/${name}${theme === "noyau" ? "" : `-${theme}`}.png` });
  await open(page, 1600, 1000);
  await shot("dashboard");
  // The demo thread: account switch at quota, handoff to Codex, shared memory.
  await page.goto("/?session=demo-helix-api");
  await expect(page.locator(".agent-chat-message").first()).toBeVisible();
  await settle(page);
  await shot("conversation");
  for (const [view, name] of [["projects", "projects"], ["todos", "tasks"], ["settings", "settings"]]) {
    await page.goto(`/?view=${view}`);
    await settle(page);
    await shot(name);
  }
  await page.goto("/");
  await settle(page);
  await page.locator(".ny-sidebar .ny-group-head").filter({ hasText: "Atlas" }).first().hover();
  await page.locator(".ny-sidebar").getByRole("button", { name: "Map Atlas" }).click();
  await expect(page.locator(".amap")).toBeVisible();
  await waitForAnimations(page);
  await shot("agent-map");
});

test("README banner", async ({ page }) => {
  await open(page, 1280, 640);
  await page.screenshot({ path: `${dir}/banner${theme === "noyau" ? "" : `-${theme}`}.png` });
});
