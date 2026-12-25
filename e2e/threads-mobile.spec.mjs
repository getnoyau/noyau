// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { longPress } from "./helpers/touch.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// "Fils" screen on phone: pinned, recent, remembered sort, pin by long press. THREADS_CAPTURE=<folder> saves screenshots.
const dir = process.env.THREADS_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openThreads(page, theme = "noyau") {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1");
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
  // The list shows before the demo threads fill it, with the archives fold alone: wait for a section of threads.
  await expect(page.locator('.ny-m-threads [data-thread-section]:not([data-thread-section="archives"])').first()).toBeVisible();
}

const allSectionIds = (page) => page.locator(".ny-m-threads [data-thread-section]").evaluateAll((nodes) => nodes.map((node) => node.dataset.threadSection));
// The archives fold always closes the list: thread sections are compared without it.
const sectionIds = async (page) => (await allSectionIds(page)).filter((id) => id !== "archives");

test("pinned and recent first, remembered sort, long press to pin", async ({ page }) => {
  await openThreads(page);
  // The Noyau agent sits alone above the pinned threads.
  await expect.poll(async () => (await sectionIds(page)).slice(0, 3)).toEqual(["core", "pinned", "recent"]);
  expect((await sectionIds(page)).length).toBeGreaterThan(3);
  const recent = page.locator('[data-thread-section="recent"] [data-thread-id]');
  expect(await recent.count()).toBeLessThanOrEqual(5);
  await expect(page.locator('[data-thread-section="recent"] [data-pinned]')).toHaveCount(0);

  // Long press: the thread menu opens without opening the thread; "Épingler" moves it up into "Épinglés".
  const row = page.locator('[data-thread-section="atlas"] [data-thread-id="demo-atlas-a11y"]');
  await longPress(row, { scroll: true });
  const menu = page.locator(".ny-thread-menu");
  await expect(menu).toBeVisible();
  await expect(page.locator(".ny-m-threads")).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Épingler/ }).click();
  await expect(page.locator('[data-thread-section="pinned"] [data-thread-id="demo-atlas-a11y"]')).toHaveCount(1);

  // "Par nom" sort: an A-Z list under the pinned and recent ones, kept after reload.
  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Par nom" }).click();
  await expect.poll(() => sectionIds(page)).toEqual(["core", "pinned", "recent", "all"]);
  const names = await page.locator('[data-thread-section="all"] .ny-m-thread-text strong').allTextContents();
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })));
  await page.reload();
  await page.locator('.workspace-dock button[aria-label^="Agents"]').click();
  await expect(page.getByRole("button", { name: "Trier les agents" })).toHaveText("Par nom");

  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Par état" }).click();
  await expect.poll(async () => (await sectionIds(page)).find((id) => id.startsWith("state-"))).toBe("state-attention");
  await page.getByRole("button", { name: "Trier les agents" }).click();
  await page.getByRole("option", { name: "Récents d'abord" }).click();
  await expect.poll(() => sectionIds(page)).toEqual(["core", "pinned", "all"]);
});

test.describe("captures", () => {
  test.skip(!dir, "captures only on demand");
  for (const theme of ["noyau", "light", "moving-castle"]) test(`threads phone ${theme}`, async ({ page }) => {
    const shot = (name) => page.screenshot({ path: `${dir}/fils-tri-telephone-${theme}-${name}.png` });
    await openThreads(page, theme);
    await waitForAnimations(page);
    await shot("projet");
    await page.getByRole("button", { name: "Trier les agents" }).click();
    await waitForAnimations(page);
    await shot("menu-tri");
    await page.getByRole("option", { name: "Par état" }).click();
    await waitForAnimations(page);
    await shot("etat");
    await longPress(page.locator('[data-thread-section="state-available"] [data-thread-id]').first(), { scroll: true });
    await waitForAnimations(page);
    await shot("appui-long");
  });
});

test("archived agents are reachable from the bottom of the phone list", async ({ page }) => {
  const { auditUi } = await import("./ui-audit.mjs");
  for (const theme of ["noyau", "light"]) {
    await openThreads(page, theme);
    expect((await allSectionIds(page)).at(-1)).toBe("archives");
    const archives = page.locator('[data-thread-section="archives"] .agent-archives');
    await archives.locator("summary").scrollIntoViewIfNeeded();
    await archives.locator("summary").click();
    await expect(archives).toHaveAttribute("open", "");
    expect(await auditUi(page, { scope: '[data-thread-section="archives"]' })).toEqual([]);
    if (dir) await page.screenshot({ path: `${dir}/threads-archives-${theme}.png` });
  }
});
