// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Accueil téléphone : raccourcis dans l'écran, un seul contour par bouton (la cloche est enveloppée pour son panneau).
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

test("raccourcis de l'accueil téléphone : cloche sans double contour, rangée dans l'écran", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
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
  // Pastille de la cloche entière, pas rognée par le rond du bouton.
  expect(r.badgeClip).toBe(0);
  for (const right of r.kids) expect(right).toBeLessThanOrEqual(375 - 15);
  expect(r.bell).toBe(r.search);
  expect(r.clipped).toEqual([]);
  await expect(page.getByRole("button", { name: "Rechercher" })).toBeVisible();
});
