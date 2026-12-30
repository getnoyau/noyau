// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Allow the selected view to open before starting the edge gesture.
const VIEW_OPEN_SETTLE_MS = 500;
// Lists keep rendering after the skeleton goes away; measure once they are complete.
const VIEW_CONTENT_SETTLE_MS = 600;

// Secondary views on phone (WebKit, simulated iOS shell, safe areas 47/34): common header below the safe area,
// no horizontal overflow, last item above the bar, back to Espace via the button and via the
// edge gesture, Espace search bar identical after the round trip, skeleton already below the header.
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];
test.use({ ...iphone, browserName: "webkit", serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 } });

const SAFE_TOP = 47;
const SAFE_BOTTOM = 34;
const shots = process.env.MOBILE_CAPTURE;
const VIEWS = [
  { id: "projects", title: "Projets" },
  { id: "todos", title: "Tâches" },
  { id: "notes", title: "Notes" },
  { id: "shared", title: "Partages" },
  { id: "admin", title: "Administration" },
  { id: "playbooks", title: "Playbooks", search: "Playbooks" },
  { id: "skills", title: "Skills", search: "Skills" },
];

async function open(page, theme) {
  await page.addInitScript(({ top, bottom }) => {
    window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
    localStorage.setItem("noyau:demo", "1");
    document.documentElement.style.setProperty("--safe-top", `${top}px`);
    document.documentElement.style.setProperty("--safe-bottom", `${bottom}px`);
  }, { top: SAFE_TOP, bottom: SAFE_BOTTOM });
  const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
  await page.goto(`${base}/?demo=1${theme === "light" ? "&theme=light" : ""}`);
  await expect(page.locator(".ny-pill-bar")).toBeVisible();
}

async function toSpace(page) {
  if (!(await page.locator(".ny-space").count())) await page.locator('.ny-pill-bar [data-tab="space"]').tap();
  await expect(page.locator(".ny-space")).toBeVisible();
}

async function openView(page, view) {
  await toSpace(page);
  if (view.search) {
    await page.locator(".ny-space-search input").fill(view.search);
    await page.locator(`[data-entry="${view.id}"]`).tap();
  } else await page.locator(`.ny-space-tile[data-tile="${view.id}"]`).tap();
  await expect(page.locator(".ny-m-viewbar h1")).toHaveText(view.title);
}

// iOS back gesture: drag from the left edge (apps/web/src/mobile/edge-swipe.js).
const edgeSwipe = (page) => page.evaluate(() => {
  const fire = (type, x) => {
    const touch = { clientX: x, clientY: 400 };
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [touch] });
    Object.defineProperty(event, "changedTouches", { value: [touch] });
    window.dispatchEvent(event);
  };
  fire("touchstart", 5);
  fire("touchend", 200);
});

// What the Espace search bar shows: type, label, alignment and text position.
const searchLook = (page) => page.locator(".ny-space-search input").evaluate((input) => {
  const style = getComputedStyle(input);
  const icon = input.parentElement.querySelector("svg")?.getBoundingClientRect();
  return { type: input.type, placeholder: input.placeholder, value: input.value, align: style.textAlign, left: Math.round(input.getBoundingClientRect().left), afterIcon: !icon || input.getBoundingClientRect().left >= icon.right - 1, labels: input.parentElement.querySelectorAll("label, .placeholder, [data-placeholder]").length };
});

// Scrolls all containers to the bottom, then compares the bottom of the last visible item to the top of the bar.
const bottomGap = (page) => page.evaluate(async () => {
  for (const el of [document.scrollingElement, ...document.querySelectorAll("main.content, main.content *")]) {
    if (el.scrollHeight > el.clientHeight + 4 && (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY))) el.scrollTop = el.scrollHeight;
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  const bar = document.querySelector(".ny-pill-bar").getBoundingClientRect().top;
  const leaves = [...document.querySelectorAll("main.content *")].filter((el) => !el.children.length && el.offsetParent && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden");
  const last = Math.max(...leaves.map((el) => el.getBoundingClientRect().bottom));
  return { bar, last };
});

for (const theme of ["noyau", "light"]) {
  test(`Espace views iPhone 390 ${theme}: header below the safe area, no overflow, back to Espace`, async ({ page }) => {
    test.setTimeout(180000);
    await open(page, theme);
    await toSpace(page);
    await expect(page.locator(".ny-home-composer")).toBeHidden();
    const first = await searchLook(page);
    expect(first).toMatchObject({ type: "text", placeholder: "Rechercher", value: "", align: expect.stringMatching(/left|start/), afterIcon: true, labels: 0 });

    for (const [index, view] of VIEWS.entries()) {
      await openView(page, view);
      await expect(page.locator(".view-skeleton")).toHaveCount(0);
      await page.waitForTimeout(VIEW_CONTENT_SETTLE_MS);
      const head = await page.locator(".ny-m-viewbar").evaluate((bar) => ({ title: bar.querySelector("h1").getBoundingClientRect().top, back: bar.querySelector(".ny-m-viewbar-back").getBoundingClientRect().top, lines: Math.round(bar.querySelector("h1").getBoundingClientRect().height / parseFloat(getComputedStyle(bar.querySelector("h1")).lineHeight)) }));
      expect(head.title, view.id).toBeGreaterThanOrEqual(SAFE_TOP);
      expect(head.back, view.id).toBeGreaterThanOrEqual(SAFE_TOP);
      expect(head.lines, view.id).toBe(1);
      expect(await page.locator("main.content h1:visible").count(), `${view.id} : un seul titre`).toBe(1);
      expect(await page.evaluate(() => document.scrollingElement.scrollWidth), view.id).toBeLessThanOrEqual(390);
      expect(await page.locator("main.content").evaluate((main) => main.scrollWidth), view.id).toBeLessThanOrEqual(390);
      if (shots) await page.screenshot({ path: shotPath(`vue-${view.id}-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".ny-m-viewbar" }), view.id).toEqual([]);
      const { bar, last } = await bottomGap(page);
      expect(last, `${view.id} : last item above the bar`).toBeLessThanOrEqual(bar);
      if (shots) await page.screenshot({ path: shotPath(`vue-${view.id}-bas-${theme}.png`, shots) });

      // Alternating back: round button, then edge gesture.
      if (index % 2) await edgeSwipe(page);
      else await page.locator(".ny-m-viewbar-back").tap();
      await expect(page.locator(".ny-space"), `${view.id} : retour vers l'Espace`).toBeVisible();
      await expect(page.locator(".ny-m-viewbar")).toHaveCount(0);
      await page.locator(".ny-space-search input").fill("");
      expect(await searchLook(page), view.id).toEqual(first);
      await expect(page.locator(".ny-home-composer")).toBeHidden();
    }
  });
}

test("views without a page (Files, Plugins, Quotas, Scheduled): the edge gesture returns to Space", async ({ page }) => {
  await open(page, "noyau");
  for (const id of ["files", "plugins", "quotas", "scheduled"]) {
    await toSpace(page);
    const tile = page.locator(`.ny-space-tile[data-tile="${id}"]`);
    if (!(await tile.count())) continue;
    await tile.tap();
    await page.waitForTimeout(VIEW_OPEN_SETTLE_MS);
    await edgeSwipe(page);
    await expect(page.locator(".ny-space"), id).toBeVisible();
    await expect(page.locator(".ny-sheet-backdrop, .ny-modal-layer")).toHaveCount(0);
  }
});

test("loading skeleton: the header is already below the safe area and does not move", async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(/\/src\/views\/todos-view\.jsx/, async (route) => { await gate; await route.continue(); });
  await open(page, "noyau");
  await toSpace(page);
  await page.locator('.ny-space-tile[data-tile="todos"]').tap();
  await expect(page.locator(".view-skeleton")).toBeVisible();
  const before = await page.locator(".ny-m-viewbar h1").evaluate((h1) => h1.getBoundingClientRect().top);
  expect(before).toBeGreaterThanOrEqual(SAFE_TOP);
  await expect(page.locator(".ny-m-viewbar h1")).toHaveText("Tâches");
  if (shots) await page.screenshot({ path: shotPath(`squelette-taches.png`, shots) });
  release();
  await expect(page.locator(".view-skeleton")).toHaveCount(0);
  expect(await page.locator(".ny-m-viewbar h1").evaluate((h1) => h1.getBoundingClientRect().top)).toBe(before);
});

for (const theme of ["noyau", "light"]) {
  test(`Skills and Playbooks iPhone 390 ${theme}: a single search, scrolling filters`, async ({ page }) => {
    await open(page, theme);
    await openView(page, VIEWS.find((view) => view.id === "skills"));
    await expect(page.locator("main.content input:visible")).toHaveCount(1);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: "main.content" })).toEqual([]);
    await page.locator(".ny-m-viewbar-back").tap();
    // Skills leaves in several steps: toSpace could look before Space is back, then tap its tab, which closes it.
    await expect(page.locator(".ny-space")).toBeVisible();
    await openView(page, VIEWS.find((view) => view.id === "playbooks"));
    await expect(page.locator(".view-skeleton")).toHaveCount(0);
    await waitForAnimations(page);
    const filters = await page.locator(".pb-filters").evaluate((el) => ({ scroll: getComputedStyle(el).overflowX, mask: getComputedStyle(el).webkitMaskImage || getComputedStyle(el).maskImage, right: el.getBoundingClientRect().right }));
    expect(filters.scroll).toMatch(/auto|scroll/);
    expect(filters.mask).toContain("gradient");
    expect(filters.right).toBeLessThanOrEqual(390);
    const metaOverflow = await page.locator(".pb-card-meta").evaluateAll((rows) => rows.filter((row) => row.scrollWidth > row.clientWidth + 1).length);
    expect(metaOverflow).toBe(0);
    expect(await auditUi(page, { scope: "main.content" })).toEqual([]);
  });
}
