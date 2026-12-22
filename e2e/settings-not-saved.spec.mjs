// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi } from "./helpers/api-mock.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

test("a setting answered by a sign-in page says the server does not respond, never \"Saved\"", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  let isBehindSignInPage = true;
  await mockApi(page, { respond: (path) => (path === "/api/config/terse-replies" ? { enabled: false, admin: true } : undefined) });
  await page.route("**/api/config/terse-replies", (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    if (isBehindSignInPage) return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Sign in</title>" });
    return route.fulfill({ json: route.request().postDataJSON() });
  });
  // Every announcement is kept: the pill fades by itself, and a glance after it would prove nothing.
  await page.addInitScript(() => { window.savedCount = 0; window.addEventListener("noyau:settings-saved", () => { window.savedCount += 1; }); });
  await page.goto("/?view=settings&section=agents");
  const setting = page.getByRole("switch", { name: "Short agent replies" });
  await expect(setting).toHaveAttribute("aria-checked", "false");
  const savedBefore = await page.evaluate(() => window.savedCount);
  await setting.click();
  await expect(page.getByRole("alert").filter({ hasText: "isn't responding" })).toBeVisible();
  await expect(setting).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => window.savedCount)).toBe(savedBefore);
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(0);

  isBehindSignInPage = false;
  await setting.click();
  await expect(setting).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
});
