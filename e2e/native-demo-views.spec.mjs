// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Native app in demo (what App Review opens first): Notes and Tasks stay usable on a phone, an iPad in portrait and a desktop width.
test.use({ serviceWorkers: "block", locale: "en-US" });

for (const [label, viewport] of [["phone", { width: 390, height: 844 }], ["ipad-portrait", { width: 820, height: 1180 }], ["desktop", { width: 1280, height: 900 }]]) {
  test(`demo Notes and Tasks are clean (${label})`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => { window.CapacitorCustomPlatform = { name: "ios", plugins: {} }; localStorage.setItem("noyau:lang", "en"); sessionStorage.setItem("noyau:demo-tour-seen", "1"); });
    const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
    await page.goto(`${base}/`);
    await page.getByRole("button", { name: /Try the demo/ }).click();
    await expect(page.locator(".content")).toBeVisible();
    const tour = page.locator(".demo-tour"); if (await tour.isVisible().catch(() => false)) await tour.locator(".x").click();
    for (const view of ["notes", "todos"]) {
      await page.goto(`${base}/?view=${view}`);
      await expect(page.locator(".content")).toBeVisible();
      await page.waitForTimeout(800);
      await page.screenshot({ path: info.outputPath(`${view}-${label}.png`) });
      expect(await auditUi(page, { scope: ".content" }), `${view} at ${viewport.width}px`).toEqual([]);
      const actions = await page.locator(".ny-topbar-actions:visible").count() ? await page.locator(".ny-topbar-actions").boundingBox() : null;
      if (actions) expect(actions.x + actions.width, `${view} top bar actions inside the edge`).toBeLessThanOrEqual(viewport.width - 8);
      if (view === "notes" && viewport.width >= 760) {
        // Three columns, or the full-width list when Notes is too narrow: the editor pane is never squeezed.
        const editor = await page.locator(".nyn-editor").count() ? await page.locator(".nyn-editor").boundingBox() : null;
        if (editor) expect(editor.width, "note editor width").toBeGreaterThan(300);
      }
      if (view === "todos") {
        const title = await page.locator(".todos-hero > div:first-child").boundingBox();
        expect(title.height, "Tasks title block hugs its text").toBeLessThan(120);
      }
    }
  });
}
