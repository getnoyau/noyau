// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Phone home: shortcuts inside the screen, a single outline per button (the bell is wrapped for its panel).
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

test("phone home shortcuts: bell without double outline, row inside the screen", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  const row = page.locator(".mobile-dashboard .mobile-home-quick");
  await expect(row).toBeVisible();
  const r = await row.evaluate((n) => ({
    right: n.getBoundingClientRect().right,
    anchorBorder: getComputedStyle(n.querySelector(".nyc-anchor")).borderTopWidth,
    kids: [...n.querySelectorAll(":scope > *")].map((k) => k.getBoundingClientRect().right),
    bell: n.querySelector(".nyc-bell").getBoundingClientRect().width,
    badgeClip: [n.querySelector(".nyc-bell"), n.querySelector(".nyc-anchor"), n].filter((e) => getComputedStyle(e).overflow !== "visible").length,
    search: n.querySelector(".mobile-home-search").getBoundingClientRect().width,
    clipped: [...n.querySelectorAll("span, strong")].filter((s) => s.offsetParent && s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent),
  }));
  expect(r.anchorBorder).toBe("0px");
  // Whole bell badge, not cropped by the button's circle.
  expect(r.badgeClip).toBe(0);
  for (const right of r.kids) expect(right).toBeLessThanOrEqual(375 - 15);
  expect(r.bell).toBe(r.search);
  expect(r.clipped).toEqual([]);
  await expect(page.getByRole("button", { name: "Rechercher" })).toBeVisible();
});
