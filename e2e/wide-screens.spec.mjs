// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Wide screens: the interface scales up (1.25 at 2560, 1.5 at 4K), grid views fill the width, menus stay anchored.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 390, height: 844, theme: "light", zoom: "" },
  { width: 1280, height: 900, theme: "noyau", zoom: "" },
  { width: 1280, height: 900, theme: "light", zoom: "" },
  { width: 2560, height: 1440, theme: "noyau", zoom: "1.25" },
  { width: 2560, height: 1440, theme: "light", zoom: "1.25" },
  { width: 3840, height: 2160, theme: "noyau", zoom: "1.5" },
  { width: 3840, height: 2160, theme: "light", zoom: "1.5" },
];

async function open(browser, { width, height, theme }, view = "dashboard") {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme, lang: "en" });
  await page.goto(`/?demo=1&view=${view}`);
  await page.locator(phone ? ".ny-pill-bar" : ".ny-sidebar").first().waitFor();
  await page.waitForLoadState("networkidle");
  await waitForAnimations(page);
  return { context, page };
}

for (const item of CASES) {
  test(`home at ${item.width} px ${item.theme}: scale ${item.zoom || "1"}, no overflow, content fills the width`, async ({ browser }) => {
    const { context, page } = await open(browser, item);
    const state = await page.evaluate(() => ({ zoom: document.documentElement.style.zoom, overflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth }));
    expect(state.zoom).toBe(item.zoom);
    expect(state.overflow).toBeLessThanOrEqual(1);
    if (item.width >= 2400) {
      // Screen px from Playwright: the dashboard spans most of the space right of the sidebar.
      const sidebar = await page.locator(".ny-sidebar").first().boundingBox();
      const board = await page.locator(".dashboard").first().boundingBox();
      expect(board.width / (item.width - sidebar.width)).toBeGreaterThan(0.85);
    }
    expect(await auditUi(page, { touchMin: item.width < 760 ? 40 : 24 })).toEqual([]);
    await context.close();
  });
}

for (const width of [1280, 2560, 3840]) {
  test(`sidebar "Show N more" stays on one line at ${width} px`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, height: Math.round(width * 0.5625), theme: "noyau" });
    // Same markup as agent-navigator.jsx renders after six agents in a project.
    const box = await page.locator(".ny-sidebar .sidebar-group-items").first().evaluate((list) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ny-group-more";
      button.textContent = "Show 12 more agents in this project";
      list.append(button);
      const rect = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return { height: rect.height, lineHeight: parseFloat(style.lineHeight), display: style.display, ellipsis: style.textOverflow, wrap: style.whiteSpace };
    });
    expect(box).toMatchObject({ display: "block", ellipsis: "ellipsis", wrap: "nowrap" });
    expect(box.height).toBeLessThan(box.lineHeight * 2);
    await context.close();
  });
}

for (const width of [1280, 2560, 3840]) {
  test(`menus open against their button at ${width} px`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, height: Math.round(width * 0.5625), theme: "noyau" }, "settings");
    const trigger = page.locator(".ny-menu-select-trigger:visible").first();
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const list = page.locator(".ny-menu-select-list:visible").first();
    await expect(list).toBeVisible();
    const [a, b] = [await trigger.boundingBox(), await list.boundingBox()];
    const gap = Math.min(Math.abs(b.y - (a.y + a.height)), Math.abs(a.y - (b.y + b.height)));
    expect(gap).toBeLessThan(16 * (width / 1280));
    expect(b.x < a.x + a.width && a.x < b.x + b.width).toBe(true);
    await context.close();
  });
}

test("scripts see one coordinate space under the scale: sizes, scroll and rects agree", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 2560, height: 900, theme: "noyau" });
  const state = await page.evaluate(async () => {
    const root = document.scrollingElement;
    const probe = document.querySelector(".dashboard");
    const before = probe.getBoundingClientRect().top + scrollY;
    scrollTo(0, 200);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const after = probe.getBoundingClientRect().top + scrollY;
    return { overflow: root.scrollWidth - innerWidth, width: [root.clientWidth, innerWidth, document.body.clientWidth], scrolled: scrollY, drift: Math.abs(after - before) };
  });
  expect(state.overflow).toBeLessThanOrEqual(0);
  expect(state.width[0]).toBe(state.width[1]);
  expect(state.scrolled).toBeGreaterThan(0);
  expect(state.drift).toBeLessThan(1);
  await context.close();
});

for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160]]) {
  test(`conversation at ${width} px: the reading column grows, the side panel runs the full height`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height }, locale: "en-US", serviceWorkers: "block" });
    const page = await context.newPage();
    await seedDemo(page, { theme: "noyau", lang: "en" });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await page.locator(".agent-workbench.open").waitFor();
    await page.waitForLoadState("networkidle");
    await waitForAnimations(page);
    const box = (selector) => page.locator(selector).first().boundingBox();
    const [nav, panel, reply, compose, split] = await Promise.all([box(".ny-sidebar"), box(".agent-workbench.open"), box(".agent-chat-message.assistant .agent-chat-bubble"), box(".agent-chat-compose"), box(".agent-chat-split")]);
    // The thread takes most of the room between the sidebar and the panel: no giant empty gutter.
    const room = panel.x - (nav.x + nav.width);
    expect(reply.width / room).toBeGreaterThan(width >= 3000 ? 0.6 : 0.7);
    expect(compose.width).toBeCloseTo(reply.width, -1);
    // The panel reaches the bottom of the conversation, beside the composer.
    expect(Math.abs(panel.y + panel.height - (split.y + split.height))).toBeLessThan(2);
    await page.screenshot({ path: test.info().outputPath(`conversation-${width}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench" })).toEqual([]);
    await context.close();
  });
}
