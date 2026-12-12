// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { isPhoneWidth, newContextFor } from "./helpers/devices.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Desktop: the views are a compact row of icons, so the agents get the height. Phone drawer and touch shell keep labeled rows.
const COMPACT_MAX_HEIGHT_PX = 72;
const TOUCH_ROW_MIN_HEIGHT_PX = 44;
const TABLET_MAX_WIDTH_PX = 1024;
const UNREAD_TASKS = 3;
const CAPTURE_DIR = process.env.COMPACT_NAV_CAPTURE || "";
const PLUGIN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16"/></svg>';
const PLUGINS = ["calendar", "groceries"].map((id) => ({ id: `noyau-${id}`, kind: "community", icon: PLUGIN_ICON, views: [{ id, title: id === "calendar" ? "Calendrier" : "Courses", kind: "frame", nav: "sidebar", icon: id }] }));
const GUIDE_DONE = { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) };

async function open(browser, { width, theme = "noyau", url = "/" }) {
  const context = await newContextFor(browser, width);
  const page = await context.newPage();
  await seedStorage(page, { lang: "fr", theme, local: GUIDE_DONE });
  await mockApi(page, { profile: { id: "owner", name: "Test", theme, primary: true }, respond: (path) => {
    if (path === "/api/config") return { modules: {}, setupCompleted: true };
    if (path === "/api/plugins/contributions") return { plugins: PLUGINS };
    if (path === "/api/todos/unread") return { unread: UNREAD_TASKS };
  } });
  await page.goto(url);
  const nav = page.locator(".ny-sidebar .main-nav");
  await expect(nav.locator('[data-nav-id="plugin:noyau-calendar/calendar"]')).toBeAttached();
  await waitForAnimations(page);
  return { context, page, nav };
}

for (const width of [1280, 800]) for (const theme of ["noyau", "light", "moving-castle"]) {
  test(`views are a compact icon row at ${width} px (${theme})`, async ({ browser }) => {
    const { context, page, nav } = await open(browser, { width, theme });
    const sidebar = page.locator(".ny-sidebar");
    await page.screenshot({ path: shotPath(`compact-nav-${width}-${theme}.png`, CAPTURE_DIR) });
    const isTablet = width < TABLET_MAX_WIDTH_PX;
    if (!isTablet) expect((await nav.boundingBox()).height).toBeLessThanOrEqual(COMPACT_MAX_HEIGHT_PX);
    // Ten views: two lines holding as many icons each, never a second line with one lonely icon.
    const tops = await nav.locator(":scope > button").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
    const lines = [...new Set(tops)].map((top) => tops.filter((other) => other === top).length);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(1);
    await expect(nav.locator(".ny-nav-label").first()).toBeHidden();

    const home = nav.getByRole("button", { name: "Accueil", exact: true });
    await expect(home).toHaveAttribute("aria-current", "page");
    const tasks = nav.getByRole("button", { name: /^Tâches, 3 / });
    await expect(tasks).toHaveAttribute("data-tip", /^Tâches, 3 /);
    await tasks.hover();
    await expect(page.locator(".ny-hovertip")).toContainText("Tâches");
    const [pin, cell] = await Promise.all([tasks.locator(".nav-badge").boundingBox(), tasks.boundingBox()]);
    expect(pin.x).toBeGreaterThanOrEqual(cell.x);
    expect(pin.x + pin.width).toBeLessThanOrEqual(cell.x + cell.width);

    expect(await auditUi(page, { scope: isTablet ? ".ny-sidebar .main-nav" : ".ny-sidebar" })).toEqual([]);
    // The castle paints every view, plugins included: no flat glyph among painted ones.
    if (theme === "moving-castle") expect(await nav.locator(":scope > button > span:first-child").evaluateAll((icons) => icons.filter((icon) => getComputedStyle(icon).backgroundImage === "none").length)).toBe(0);
    const projects = nav.getByRole("button", { name: "Projets", exact: true });
    await projects.click();
    await expect(projects).toHaveAttribute("aria-current", "page");
    await expect(home).not.toHaveAttribute("aria-current", "page");

    // Customizing brings the names back.
    await sidebar.locator(".ny-nav-customize").click();
    await expect(nav.locator(".ny-nav-edit-label", { hasText: "Calendrier" })).toBeVisible();
    await context.close();
  });
}

for (const { width, url, theme } of [390, 1280].flatMap((width) => ["noyau", "light"].map((theme) => ({ width, theme, url: width === 390 ? "/" : "/?touch=1" })))) {
  test(`${isPhoneWidth(width) ? "phone drawer" : "touch shell"} keeps labeled rows (${width} px, ${theme})`, async ({ browser }) => {
    const { context, page, nav } = await open(browser, { width, url, theme });
    // The bottom bar hides the phone drawer (mobile.css): show it directly.
    if (isPhoneWidth(width)) await page.locator(".ny-sidebar").evaluate((sidebar) => { sidebar.classList.add("open"); sidebar.style.setProperty("display", "flex", "important"); });
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`labeled-nav-${width}-${theme}.png`, CAPTURE_DIR) });
    const label = nav.locator(".ny-nav-label", { hasText: "Projets" });
    await expect(label).toBeVisible();
    const rows = await nav.locator(":scope > button").evaluateAll((buttons) => buttons.map((button) => { const box = button.getBoundingClientRect(); return { left: box.left, height: box.height }; }));
    expect(new Set(rows.map((row) => row.left)).size).toBe(1);
    for (const row of rows) expect(row.height).toBeGreaterThanOrEqual(TOUCH_ROW_MIN_HEIGHT_PX);
    expect(await auditUi(page, { scope: ".main-nav" })).toEqual([]);
    await context.close();
  });
}
