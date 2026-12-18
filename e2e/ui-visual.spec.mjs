// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DEMO_VIEWS, THEMES, newDemoPage, openDemoView } from "./helpers/demo-views.mjs";

// Visual regression: one baseline per demo view, phone and desktop, dark and light (e2e/ui-visual.spec.mjs-snapshots/).
// Baselines come from the test machine (skill noyau-integrate); refresh them there with --update-snapshots (docs/ui-quality.md), never from another machine.

test.describe.configure({ mode: "parallel" });

const VISUAL_WIDTHS = [390, 1280];
// What changes on its own: clocks, avatars, live graphs, the map canvas, the elapsed time of a working agent.
const MASKED = [
  "canvas", "video", "img[src^='http']", ".user-avatar", ".ny-thread-time", ".working-elapsed", "time",
  ".usage-rings", ".quota-stats", "[data-visual-mask]",
];

for (const view of DEMO_VIEWS) {
  for (const theme of THEMES) {
    for (const width of VISUAL_WIDTHS) {
      test(`${view.id} looks the same (${theme}, ${width}px)`, async ({ browser }) => {
        test.setTimeout(90_000);
        const page = await newDemoPage(browser, width);
        await openDemoView(page, { view, width, theme, fixedClock: true });
        await expect(page).toHaveScreenshot(`${view.id}-${theme}-${width}.png`, {
          mask: MASKED.map((selector) => page.locator(selector)),
          animations: "disabled",
          caret: "hide",
          // Tolerant: anti-aliasing and sub-pixel text moves, not a misplaced block.
          maxDiffPixelRatio: 0.02,
          threshold: 0.3,
          timeout: 15_000,
        });
      });
    }
  }
}
