// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Tablet widths (768, 1024) next to phone and desktop: Multichat, the Settings navigation strip and the Map stay clean.
// SHOT_DIR keeps the captures for the before/after board.
test.use({ serviceWorkers: "block" });
const SHOT_DIR = process.env.SHOT_DIR || "";
const WIDTHS = [768, 1024, 390, 1280];
const THEMES = ["noyau", "light"];

async function open(page, { width, theme, url, ready }) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedDemo(page, { theme, lang: "en" });
  await page.goto(`${url}&theme=${theme}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.locator(ready).first().waitFor();
  await waitForAnimations(page);
}

for (const theme of THEMES) for (const width of WIDTHS) {
  test(`multichat at ${width}px, ${theme}`, async ({ page }) => {
    await open(page, { width, theme, url: "/?demo=1&view=multichat", ready: ".multichat-agents" });
    const multichat = page.locator(".multichat");
    if (width < 900) {
      // One readable slot at a time, switched from the tabs.
      await expect(multichat).toHaveClass(/is-single/);
      await expect(page.locator(".multichat-grid")).toHaveCount(0);
      await expect(page.locator(".multichat-switcher [role=tab]").first()).toBeVisible();
      const cell = await page.locator(".multichat-single").boundingBox();
      expect(cell.width).toBeGreaterThanOrEqual(width < 760 ? 360 : 460);
    } else {
      await expect(multichat).not.toHaveClass(/is-single/);
      await expect(page.locator(".multichat-grid")).toBeVisible();
    }
    await page.locator(".multichat .agent-conversation, .multichat-module").first().waitFor();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`multichat-${width}-${theme}.png`, SHOT_DIR) });
    expect(await auditUi(page, { scope: ".multichat" })).toEqual([]);
  });

  test(`settings navigation at ${width}px, ${theme}`, async ({ page }) => {
    await open(page, { width, theme, url: "/?demo=1&view=settings&section=appearance", ready: ".ny-settings" });
    const toc = page.locator(".ny-settings-toc");
    if (width >= 760 && width < 1100) {
      // A scrolling strip: the hidden side fades, the open section sits in view, the arrows reach the rest.
      await expect(toc).toHaveCSS("overflow-x", "auto");
      await expect.poll(() => toc.evaluate((el) => el.hasAttribute("data-more-start") || el.hasAttribute("data-more-end"))).toBe(true);
      const strip = await toc.boundingBox();
      const active = await toc.locator("button.active").boundingBox();
      expect(active.x).toBeGreaterThanOrEqual(strip.x);
      expect(active.x + active.width).toBeLessThanOrEqual(strip.x + strip.width);
      const arrow = page.locator(".ny-scroll-arrow.start, .ny-scroll-arrow.end").first();
      await expect(arrow).toBeVisible();
      const before = await toc.evaluate((el) => el.scrollLeft);
      await arrow.click();
      await expect.poll(() => toc.evaluate((el) => el.scrollLeft)).not.toBe(before);
      await toc.evaluate((el) => { el.scrollLeft = 0; });
      await expect(page.locator(".ny-scroll-arrow.start")).toHaveCount(0);
      await expect(toc).toHaveAttribute("data-more-end", "");
    } else if (width >= 1100) {
      // Two columns: the navigation is a full list, nothing to scroll and no arrow.
      await expect(page.locator(".ny-scroll-arrow")).toHaveCount(0);
    }
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`settings-${width}-${theme}.png`, SHOT_DIR) });
    expect(await auditUi(page, { scope: ".ny-settings" })).toEqual([]);
  });

  test(`map at ${width}px, ${theme}`, async ({ page }) => mapCase(page, width, theme));
}

// The map also at 1440 px, where its labels sit on the widest canvas.
for (const theme of THEMES) test(`map at 1440px, ${theme}`, async ({ page }) => mapCase(page, 1440, theme));

function luminance([r, g, b]) {
  const channel = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

async function mapCase(page, width, theme) {
  await open(page, { width, theme, url: "/?demo=1&view=map&project=atlas", ready: ".amap-panel .amap-item" });
  if (width > 900) {
    // Desktop side panel: the figures and the legend end before it.
    const panel = await page.locator(".amap-panel").boundingBox();
    for (const selector of [".amap-kpis", ".amap-legend"]) {
      const box = await page.locator(selector).boundingBox();
      expect(box.x + box.width, `${selector} runs under the panel`).toBeLessThanOrEqual(panel.x);
    }
  }
  // Node labels (SVG, outside the audit's contrast check): at least 4.5:1 on the map background.
  const colors = await page.evaluate(() => {
    const rgb = (value) => { const probe = document.createElement("canvas").getContext("2d"); probe.fillStyle = value; probe.fillRect(0, 0, 1, 1); return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const label = getComputedStyle(document.querySelector(".amap-label"));
    return { fill: rgb(label.fill), background: rgb(getComputedStyle(document.querySelector(".amap")).getPropertyValue("--am-bg").trim()) };
  });
  const [light, dark] = [luminance(colors.fill), luminance(colors.background)].sort((a, b) => b - a);
  expect((light + 0.05) / (dark + 0.05), `label ${colors.fill} on ${colors.background}`).toBeGreaterThanOrEqual(4.5);
  await page.screenshot({ path: shotPath(`map-${width}-${theme}.png`, SHOT_DIR) });
  expect(await auditUi(page, { scope: ".amap" })).toEqual([]);
}
