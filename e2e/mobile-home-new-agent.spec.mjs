// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Phone home: the « + » Nouvel agent is centered in its button and aligned with the Menu button.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

for (const scheme of ["dark", "light"]) test(`Nouvel agent button centered (${scheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme });
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  const button = page.locator(".mobile-dashboard .ny-home-top .ny-home-new");
  await expect(button).toBeVisible();
  const m = await button.evaluate((b) => {
    const r = b.getBoundingClientRect(), i = b.querySelector("svg").getBoundingClientRect();
    const menu = b.closest(".ny-home-top").firstElementChild.getBoundingClientRect();
    return { dy: (i.top + i.bottom) / 2 - (r.top + r.bottom) / 2, dx: (i.left + i.right) / 2 - (r.left + r.right) / 2, h: r.height, vsText: (r.top + r.bottom) / 2 - (menu.top + menu.bottom) / 2 };
  });
  console.log(scheme, JSON.stringify(m));
  await page.screenshot({ path: shotPath(`home-new-agent-${scheme}.png`), clip: { x: 0, y: 0, width: 390, height: 260 } });
  expect(Math.abs(m.dy)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(m.dx)).toBeLessThanOrEqual(0.5);
  expect(m.h).toBeGreaterThanOrEqual(40);
  expect(Math.abs(m.vsText)).toBeLessThanOrEqual(1);
  expect(await auditUi(page, { scope: ".mobile-dashboard .ny-home-top" })).toEqual([]);
});
