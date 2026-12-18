// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Main pages share one PageHeader under the top bar: one visible title, same box on every page (docs/ui-norms.md).
test.use({ serviceWorkers: "block" });

const PAGES = [
  { view: "dashboard", ready: ".page.dashboard" },
  { view: "projects", ready: ".pw-card" },
  { view: "todos", ready: ".todos-hero" },
  { view: "notes", ready: "[class*='nyn-']" },
  { view: "shared", ready: ".nysw" },
  { view: "playbooks", ready: ".pb-view" },
  { view: "missions", ready: ".missions-filters" },
  { view: "plans", ready: ".npl" },
];
const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 768, height: 1024 }, { width: 390, height: 844 }];

for (const viewport of VIEWPORTS) {
  test(`main pages share one page header at ${viewport.width}px`, async ({ context }, info) => {
    test.setTimeout(300_000);
    const phone = viewport.width < 760;
    for (const theme of ["noyau", "light"]) {
      const boxes = [];
      for (const { view, ready } of PAGES) {
        const label = `${view} ${viewport.width}px ${theme}`;
        // One fresh page per view: Firefox aborts a navigation that lands while the previous page is still busy.
        const page = await context.newPage();
        await page.setViewportSize(viewport);
        await page.goto(`/?demo=1&theme=${theme}&view=${view}`, { waitUntil: "domcontentloaded" });
        await page.locator(ready).first().waitFor({ state: "visible", timeout: 60_000 });
        // Lazy images on screen (playbook covers) finish loading before the capture.
        await page.waitForFunction(() => [...document.querySelectorAll(".content img")].every((img) => {
          const box = img.getBoundingClientRect();
          return box.bottom < 0 || box.top > innerHeight || box.width === 0 || (img.complete && img.naturalWidth > 0);
        }), null, { timeout: 30_000 });
        await waitForAnimations(page);
        expect(await page.locator("h1:visible").count(), `${label}: one visible title`).toBe(1);
        if (!phone) {
          const head = page.locator(".content > .ny-page-head");
          await expect(head.locator("h1"), label).toBeVisible();
          await expect(head.locator(".nyp-page-title p"), `${label}: description`).toBeVisible();
          await expect(page.locator(".ny-topbar-title h2"), `${label}: no title in the top bar`).toHaveCount(0);
          const box = await head.boundingBox();
          boxes.push({ view, x: Math.round(box.x), y: Math.round(box.y), height: Math.round(box.height) });
        }
        if (phone) expect(await page.locator("h1").count(), `${label}: the view bar (or the phone home) is the only title, not even a hidden one`).toBe(1);
        if (phone && !["dashboard", "notes"].includes(view)) await expect(page.locator(".ny-page-head .nyp-page-title p"), `${label}: description stays on the phone`).toBeVisible();
        await page.screenshot({ path: info.outputPath(`${view}-${theme}.png`) });
        expect(await auditUi(page, { scope: phone ? ".content" : ".content > .ny-page-head" }), `auditUi ${label}`).toEqual([]);
        await page.close();
      }
      if (!phone) {
        const [first] = boxes;
        for (const box of boxes) expect({ ...box, view: first.view }, `${box.view} header box matches ${first.view}`).toEqual(first);
      }
    }
  });
}
