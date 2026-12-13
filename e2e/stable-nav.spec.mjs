// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi, slowApi } from "./ui-audit.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Collect frames long enough to check first-visit stability.
const FIRST_VISIT_OBSERVATION_MS = 500;

// The navigation is complete from its first frame: plugin entries (Calendrier, Courses, Budget) no longer pop in and push the rest down.
const PLUGINS = ["Calendrier", "Courses", "Budget"].map((title, index) => {
  const id = ["calendar", "groceries", "finances"][index];
  return { id: `noyau-${id}`, name: title, version: "2.0.0", kind: "community", verified: true, permissions: [], views: [{ id, title, kind: "frame", nav: "sidebar", icon: id }], widgets: [], commands: [], slashCommands: [] };
});
const API_DELAY = 1500;

// Records, on every frame from the first paint, how many entries the bar shows and where its last one sits.
const sampleBar = (selector) => {
  const frames = [];
  window.__barFrames = frames;
  const sample = () => {
    const items = [...document.querySelectorAll(selector)].filter((node) => node.getBoundingClientRect().width > 0);
    const last = items.at(-1)?.getBoundingClientRect();
    if (items.length) frames.push({ count: items.length, top: last ? Math.round(last.top) : null, left: last ? Math.round(last.left) : null, skeleton: Boolean(document.querySelector(".ny-nav-skeleton")) });
    if (frames.length < 2000) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
};
const barFrames = (page) => page.evaluate(() => window.__barFrames || []);
const distinct = (frames) => [...new Set(frames.map((frame) => `${frame.count}@${frame.top},${frame.left}`))];

test.describe("Stable navigation while loading", () => {
  test.describe.configure({ mode: "serial" });
  let server;
  test.beforeAll(async () => {
    test.setTimeout(90_000);
    server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 30\n", ports: [5354, 5355] });
  });
  test.afterAll(async () => { await server?.stop(); });

  async function open(browser, { width, theme, selector }) {
    const phone = width < 760;
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block", locale: "fr-FR", colorScheme: theme === "light" ? "light" : "dark" });
    await server.login(context);
    await seedStorage(context, { lang: null, theme, local: { "noyau:onboarding-dismissed": "1" } });
    await context.addInitScript(sampleBar, selector);
    const page = await context.newPage();
    await slowApi(page, API_DELAY);
    // Registered last, so it answers before slowApi: plugins arrive well after everything else.
    await page.route("**/api/plugins/contributions", async (route) => { await new Promise((resolve) => setTimeout(resolve, API_DELAY + 500)); await route.fulfill({ json: { plugins: PLUGINS, reinstall: [] } }); });
    return { context, page };
  }
  const skipAssistant = async (page) => {
    const skip = page.getByRole("button", { name: "Passer l'assistant" });
    if (await skip.isVisible({ timeout: 2_000 }).catch(() => false)) await skip.click();
  };

  for (const theme of ["noyau", "light"]) {
    test(`desktop 1280 ${theme}: the sidebar keeps its tabs and their positions from first render to the end`, async ({ browser }) => {
      test.setTimeout(90_000);
      const tabs = ".sidebar .main-nav > button";
      const { context, page } = await open(browser, { width: 1280, theme, selector: tabs });
      try {
        // First start on this device: the views wait as skeleton rows, then show complete at once.
        await page.goto(`${server.url}/`);
        await skipAssistant(page);
        await expect(page.locator(".sidebar .main-nav").getByRole("button", { name: "Budget", exact: true })).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(FIRST_VISIT_OBSERVATION_MS);
        const first = await barFrames(page);
        expect(distinct(first), "first visit").toHaveLength(1);
        // Single-user server: no "Partages" tab (ead0416b); Multichat, Plans and Playbooks are always there.
        expect(first[0].count).toBe(10);

        // Next start: the remembered list is drawn on the first frame, identical to the final one.
        await page.goto(`${server.url}/`);
        await expect(page.locator(".ny-nav-skeleton")).toHaveCount(0);
        await expect(page.locator(".sidebar")).toBeVisible();
        expect(await auditUi(page, { scope: ".sidebar" })).toEqual([]);
        await page.waitForTimeout(API_DELAY * 2 + 1_500);
        const again = await barFrames(page);
        expect(again.some((frame) => frame.skeleton), "needless skeleton on return").toBe(false);
        expect(distinct(again), "next visit").toHaveLength(1);
        expect(again[0].count).toBe(10);
        expect(await auditUi(page, { scope: ".sidebar" })).toEqual([]);
      } finally { await context.close(); }
    });
  }

  test("phone 390: the bottom bar keeps its buttons and their positions while loading", async ({ browser }) => {
    test.setTimeout(90_000);
    const { context, page } = await open(browser, { width: 390, theme: "noyau", selector: ".ny-pill-bar > button" });
    try {
      await page.goto(`${server.url}/`);
      await skipAssistant(page);
      await expect(page.locator(".ny-pill-bar")).toBeVisible();
      await page.waitForTimeout(API_DELAY * 2 + 1_000);
      // Pin the tiles that depend on late data (plugins, admin), then start again.
      const profile = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith("noyau:plugin-nav:"))?.split(":").pop());
      expect(profile, "plugins remembered for the profile").toBeTruthy();
      await page.evaluate((key) => localStorage.setItem(key, JSON.stringify(["plugins", "admin"])), `noyau:mobile-pin:${profile}`);
      await page.goto(`${server.url}/`);
      await expect(page.locator('.ny-pill-bar [data-pin="plugins"]')).toBeVisible();
      await page.waitForTimeout(API_DELAY * 2 + 1_500);
      const frames = await barFrames(page);
      expect(distinct(frames), "bottom bar").toHaveLength(1);
      expect(await auditUi(page, { scope: ".ny-pill-bar", touchMin: 40 })).toEqual([]);
    } finally { await context.close(); }
  });
});
