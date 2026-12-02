// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Accueil téléphone : le « + » Nouvel agent est centré dans son bouton et aligné sur le titre.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

for (const scheme of ["dark", "light"]) test(`bouton Nouvel agent centré (${scheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1");
  const button = page.locator(".mobile-dashboard .mobile-home-welcome .ny-newmenu-trigger");
  await expect(button).toBeVisible();
  const m = await button.evaluate((b) => {
    const r = b.getBoundingClientRect(), i = b.querySelector("svg").getBoundingClientRect();
    const h1 = b.closest(".mobile-home-welcome").querySelector("h1").getBoundingClientRect(), text = b.closest(".mobile-home-welcome").firstElementChild.getBoundingClientRect();
    return { dy: (i.top + i.bottom) / 2 - (r.top + r.bottom) / 2, dx: (i.left + i.right) / 2 - (r.left + r.right) / 2, h: r.height, vsText: (r.top + r.bottom) / 2 - (text.top + text.bottom) / 2, vsH1: (r.top + r.bottom) / 2 - (h1.top + h1.bottom) / 2 };
  });
  console.log(scheme, JSON.stringify(m));
  await page.screenshot({ path: `.data/e2e-results/home-new-agent-${scheme}.png`, clip: { x: 0, y: 0, width: 390, height: 260 } });
  expect(Math.abs(m.dy)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(m.dx)).toBeLessThanOrEqual(0.5);
  expect(m.h).toBeGreaterThanOrEqual(40);
  expect(Math.abs(m.vsText)).toBeLessThanOrEqual(1);
  expect(await auditUi(page, { scope: ".mobile-dashboard .mobile-home-welcome" })).toEqual([]);
});
