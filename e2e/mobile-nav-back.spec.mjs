// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";

// Allow the opened view to register its history entry.
const HISTORY_ENTRY_WAIT_MS = 250;
// Allow the settings chunk to settle before observing skeletons.
const SETTINGS_LOAD_WAIT_MS = 1500;
// Allow plugin state to persist before reloading.
const PLUGIN_CACHE_WAIT_MS = 300;
// Observe the order after delayed plugin data arrives.
const PLUGIN_ORDER_OBSERVATION_MS = 2800;

// Phone back (browser back, Android button and iOS edge swipe share the back stack): what Espace opens returns to Espace.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function start(page) {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); sessionStorage.setItem("noyau:demo-tour-seen", "1");
  });
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-pill-bar")).toBeVisible();
}

async function openSpace(page) {
  await page.locator('.ny-pill-bar [data-tab="space"]').click();
  await expect(page.locator(".ny-space")).toBeVisible();
}

// Left Espace for a view, a sheet or a window.
const left = (page) => page.evaluate(() => !document.querySelector(".ny-space") || Boolean(document.querySelector('[role="dialog"]')));

test("back from each Space tile: Space comes back", async ({ page }) => {
  await start(page);
  await openSpace(page);
  const tiles = await page.locator(".ny-space [data-tile]").evaluateAll((items) => items.map((item) => item.dataset.tile));
  expect(tiles.length).toBeGreaterThan(5);
  for (const id of tiles) {
    await page.locator(`.ny-space [data-tile="${id}"]`).click();
    await expect.poll(() => left(page), { message: id }).toBe(true);
    await page.waitForTimeout(HISTORY_ENTRY_WAIT_MS);
    await page.evaluate(() => history.back());
    await expect(page.locator(".ny-space"), id).toBeVisible();
    await expect(page.locator('[role="dialog"]'), id).toHaveCount(0);
  }
  // Second back leaves Espace for the page under it, never the settings.
  await page.evaluate(() => history.back());
  await expect(page.locator(".ny-space")).toHaveCount(0);
  await expect(page.locator(".settings-page")).toHaveCount(0);
});

test("Scheduled: the section arrow and back return to Space, not to Settings", async ({ page }) => {
  await start(page);
  await openSpace(page);
  await page.locator('.ny-space [data-tile="scheduled"]').click();
  const back = page.locator(".ny-m-settings-back");
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator(".ny-space")).toBeVisible();
  await expect(page.locator(".settings-page")).toHaveCount(0);

  // Settings opened from the gear: a section goes back to the list, then to Espace.
  await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
  await page.locator('.ny-m-settings-row[data-section="apparence"]').click();
  await expect(page.locator('.ny-m-settings-page[data-section="apparence"]')).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.locator(".ny-m-settings-list")).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(page.locator(".ny-space")).toBeVisible();
});

test("opening Settings: no skeleton, a single short animation", async ({ page }) => {
  await start(page);
  // Espace fetches the settings chunk as it opens.
  await openSpace(page);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType("resource").some((entry) => /settings-view/.test(entry.name)))).toBe(true);
  await page.waitForTimeout(SETTINGS_LOAD_WAIT_MS);
  await page.evaluate(() => {
    window.__skeleton = false;
    new MutationObserver(() => { if (document.querySelector(".view-skeleton")) window.__skeleton = true; }).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator(".ny-space").getByRole("button", { name: "Réglages" }).click();
  const list = page.locator(".ny-m-settings-list");
  await expect(list).toBeVisible();
  const motion = await list.evaluate((node) => {
    const own = node.getAnimations().map((item) => item.effect.getTiming().duration);
    const parents = [];
    for (let el = node.parentElement; el; el = el.parentElement) parents.push(...el.getAnimations());
    return { own, parents: parents.length };
  });
  expect(motion.own.length).toBeLessThanOrEqual(1);
  for (const duration of motion.own) expect(duration).toBeLessThanOrEqual(200);
  expect(motion.parents).toBe(0);
  expect(await page.evaluate(() => window.__skeleton)).toBe(false);

  // Search field: icon and placeholder share one centre line.
  const field = page.locator(".ny-settings-search");
  const [box, icon, input] = await Promise.all([field.boundingBox(), field.locator("svg").boundingBox(), field.locator("input").boundingBox()]);
  const mid = box.y + box.height / 2;
  expect(Math.abs(icon.y + icon.height / 2 - mid)).toBeLessThanOrEqual(1);
  expect(Math.abs(input.y + input.height / 2 - mid)).toBeLessThanOrEqual(1);
});

test("a pinned tile is the same size as the other bar icons", async ({ page }) => {
  await start(page);
  await openSpace(page);
  for (const id of await page.locator(".ny-space [data-tile]").evaluateAll((items) => items.map((item) => item.dataset.tile))) {
    const size = await page.locator(`.ny-space [data-tile="${id}"] .ny-space-tile-icon svg`).first().evaluate((svg) => {
      if (svg.classList.contains("ny-mark-glyph")) return { w: 99, h: 99 };
      const box = svg.getBBox();
      return { w: box.width, h: box.height };
    });
    // Drawn within the 24-unit grid at the size of Accueil (17 units): a flat glyph looks smaller in the bar.
    expect(Math.min(size.w, size.h), id).toBeGreaterThanOrEqual(13);
  }
  await page.locator('.ny-space [data-tile="quotas"]').dispatchEvent("contextmenu");
  const pinned = page.locator('.ny-pill-bar [data-pin="quotas"] svg');
  await expect(pinned).toBeVisible();
  // Under load the new tile can still be mid colour transition: compare settled styles.
  await waitForAnimations(page);
  const [home, pin] = await Promise.all([page.locator('.ny-pill-bar [data-tab="home"] svg'), pinned].map((item) => item.evaluate((svg) => ({ w: svg.getBoundingClientRect().width, stroke: getComputedStyle(svg).strokeWidth, color: getComputedStyle(svg).color }))));
  // A pinned module wears the same neutral color as the other tabs, not its Space tile hue.
  expect(pin).toEqual(home);
});

test("Espace: the final grid from the first frame, even when plugins arrive late", async ({ page }) => {
  const me = { id: "kim", name: "Kim", theme: "noyau", primary: false, hasPassword: true };
  const plugin = { id: "meteo", name: "Météo", kind: "installed", views: [{ id: "home", title: "Météo", nav: "more" }] };
  let slow = false;
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); });
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (slow && pathname === "/api/plugins/contributions") await new Promise((done) => setTimeout(done, 2500));
    const body = pathname === "/api/auth/session" ? { authenticated: true, profile: me } : pathname === "/api/profiles" ? { profiles: [me], activeProfileId: me.id }
      : pathname === "/api/sessions" ? { sessions: [], quotas: {}, assistants: {} } : pathname === "/api/plugins/contributions" ? { plugins: [plugin] } : pathname === "/api/projects" ? { projects: [] } : pathname === "/api/todos" ? { todos: [], folders: [] }
        : pathname === "/api/modules" ? { modules: [], proposals: [] } : pathname === "/api/system/power" ? { sleeping: false } : {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const ids = () => page.locator(".ny-space [data-tile]").evaluateAll((items) => items.map((item) => item.dataset.tile));
  await page.goto("/");
  await openSpace(page);
  await expect.poll(ids).toContain("plugins");
  const settled = await ids();
  await page.waitForTimeout(PLUGIN_CACHE_WAIT_MS);
  slow = true;
  await page.reload();
  await openSpace(page);
  expect(await ids()).toEqual(settled);
  await page.waitForTimeout(PLUGIN_ORDER_OBSERVATION_MS);
  expect(await ids()).toEqual(settled);
});
