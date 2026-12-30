// SPDX-License-Identifier: AGPL-3.0-only
// Main views of the demo (router: apps/web/src/app/hooks/use-navigation.js VALID_URL_VIEWS, plus Home and a conversation).
// Legacy plugin aliases (calendar, groceries) redirect elsewhere and are left out.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { waitForAnimations, waitForQuietDom } from "./settle.mjs";

export const DEMO_VIEWS = [
  { id: "dashboard", query: "" },
  { id: "conversation", query: "session=demo-atlas-checkout" },
  { id: "projects", query: "view=projects" },
  { id: "map", query: "view=map" },
  { id: "todos", query: "view=todos" },
  { id: "notes", query: "view=notes" },
  { id: "settings", query: "view=settings" },
  { id: "admin", query: "view=admin" },
  { id: "setup", query: "view=setup" },
  { id: "skills", query: "view=skills" },
  { id: "shared", query: "view=shared" },
  { id: "playbooks", query: "view=playbooks" },
  { id: "missions", query: "view=missions" },
  { id: "multichat", query: "view=multichat" },
  { id: "plans", query: "view=plans" },
];

export const MATRIX_WIDTHS = [320, 390, 768, 1024, 1280, 1440];
export const SECTION_WIDTHS = [390, 768, 1024, 1440];

// Settings and Administration sections, read from the palette lists so a new section is covered without editing this file.
const SECTIONS_SOURCE = fs.readFileSync(path.join(import.meta.dirname, "../../apps/web/src/shell/settings-sections.jsx"), "utf8");
const sectionIds = (list) => [...(SECTIONS_SOURCE.match(new RegExp(`export const ${list} = \\[([\\s\\S]*?)\\];`))?.[1] || "").matchAll(/\["([\w-]+)",/g)].map((match) => match[1]);
export const SECTION_VIEWS = [
  ...sectionIds("SETTINGS_SECTION_LINKS").map((id) => ({ id: `settings-${id}`, query: `view=settings&section=${id}`, section: id })),
  ...sectionIds("ADMIN_SECTION_LINKS").map((id) => ({ id: `admin-${id}`, query: `view=admin&section=${id}`, section: id })),
];
// "noyau" is the dark default theme.
export const THEMES = ["noyau", "light"];
const PHONE_MAX_WIDTH = 759;
const VIEW_TIMEOUT_MS = 30_000;
// Fixed demo clock: relative times ("3 min ago") and dates stay the same from run to run.
export const DEMO_NOW = new Date("2026-06-15T10:00:00Z");

export const viewportFor = (width) => ({ width, height: width <= PHONE_MAX_WIDTH ? 844 : 900 });

// Playwright keeps the contexts a test makes by hand until the worker ends: 36 pages for 6 workers, about 4 GB more.
let opened = [];
async function closeEarlierPages(info) {
  const earlier = opened.filter((entry) => entry.info !== info);
  opened = opened.filter((entry) => entry.info === info);
  await Promise.all(earlier.map(({ context }) => context.close()));
}

/** New page whose device matches the width: phone widths get touch, so touch-only styles (44 px targets) apply. */
export async function newDemoPage(browser, width) {
  const phone = width <= PHONE_MAX_WIDTH;
  const info = test.info();
  await closeEarlierPages(info);
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL, locale: "en-US", timezoneId: "Europe/Paris", serviceWorkers: "block",
    viewport: viewportFor(width), hasTouch: phone, isMobile: phone,
  });
  opened.push({ info, context });
  return context.newPage();
}

/** Opens a demo view at a width, theme and language, tour off, and waits for its content to settle. */
export async function openDemoView(page, { view, width, theme, lang = "en", fixedClock = false }) {
  if (fixedClock) await page.clock.setFixedTime(DEMO_NOW);
  await page.addInitScript((language) => {
    if (!language.includes("-")) localStorage.setItem("noyau:lang", language);
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, lang);
  const params = ["demo=1", `theme=${theme}`, lang.includes("-") ? `lang=${lang}` : "", view.query].filter(Boolean).join("&");
  await page.goto(`/?${params}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await expect(page.locator(".content")).toBeVisible({ timeout: VIEW_TIMEOUT_MS });
  // Lazy views first show a skeleton; the audit and screenshots target the loaded view.
  await expect(page.locator(".content :is([aria-busy=true], .ny-loading)")).toHaveCount(0, { timeout: VIEW_TIMEOUT_MS }).catch(() => {});
  if (view.section) await expect(page.locator(`#reglages-${view.section}`)).toBeVisible({ timeout: VIEW_TIMEOUT_MS }).catch(() => {});
  const tour = page.locator(".demo-tour");
  if (await tour.isVisible().catch(() => false)) await tour.locator(".x").click();
  await page.evaluate(() => document.fonts.ready);
  await waitForQuietDom(page);
  await waitForAnimations(page);
}
