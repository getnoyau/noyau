// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Allow the uncovered logos to settle before checking their identity.
const COVER_RETURN_SETTLE_MS = 300;
// Allow dashboard images to load before recording their sources.
const DASHBOARD_LOAD_SETTLE_MS = 500;
// Allow the background state to settle before returning to the foreground.
const BACKGROUND_SETTLE_MS = 300;
// Observe beyond the dashboard poll to detect unexpected image reloads.
const DASHBOARD_POLL_WINDOW_MS = 6000;

// Back to foreground (iPhone): agent logos stay displayed, without unmounting or reloading.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

const setVisibility = (page, state) => page.evaluate((value) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);
const tagLogos = (page, selector) => page.evaluate((query) => [...document.querySelectorAll(query)].map((img, index) => { img.dataset.resumeTag = String(index); return img.getAttribute("src"); }), selector);
const sameLogos = (page, selector) => page.evaluate((query) => [...document.querySelectorAll(query)].map((img) => ({ tag: img.dataset.resumeTag || null, src: img.getAttribute("src"), shown: img.getClientRects().length > 0 && img.complete && img.naturalWidth > 0 })), selector);

test("Face ID cover keeps agent logos laid out and loaded across a background return", async ({ page }) => {
  await page.goto("/e2e/resume-logos.html");
  const logos = page.locator("img.resume-logo");
  await expect(logos).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.logoLoads)).toBe(3);
  const sources = await tagLogos(page, "img.resume-logo");

  await page.evaluate(() => window.setAppState({ isActive: false }));
  await setVisibility(page, "hidden");
  const cover = page.locator(".biometric-cover");
  await expect(cover).toBeVisible();
  // Under the cover the app is still rendered (no display:none) but unreachable, and the cover hides it entirely.
  const covered = await page.evaluate(() => {
    const content = document.querySelector(".biometric-content");
    const img = document.querySelector("img.resume-logo"); const box = img.getBoundingClientRect();
    return { inert: content.inert, ariaHidden: content.getAttribute("aria-hidden"), laidOut: img.getClientRects().length > 0, top: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest(".biometric-cover") !== null };
  });
  expect(covered).toEqual({ inert: true, ariaHidden: "true", laidOut: true, top: true });

  await page.evaluate(() => { window.testNow += 20_000; });
  await setVisibility(page, "visible");
  await page.evaluate(() => window.setAppState({ isActive: true }));
  await expect(cover).toHaveCount(0);
  await page.waitForTimeout(COVER_RETURN_SETTLE_MS);
  const after = await sameLogos(page, "img.resume-logo");
  expect(after).toEqual(sources.map((src, index) => ({ tag: String(index), src, shown: true })));
  expect(await page.evaluate(() => window.logoLoads)).toBe(3);
  expect(await page.evaluate(() => document.querySelector(".biometric-content").inert)).toBe(false);
});

test("phone dashboard keeps the same logo images when the page is hidden then shown again", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1");
  const selector = ".mobile-dashboard .ny-home-card-icon img";
  await expect(page.locator(selector).first()).toBeVisible();
  await page.waitForTimeout(DASHBOARD_LOAD_SETTLE_MS);
  const sources = await tagLogos(page, selector);
  expect(sources.length).toBeGreaterThan(0);
  const requests = [];
  page.on("request", (request) => { if (request.resourceType() === "image" || /\/logo(?:\?|$)/.test(request.url())) requests.push(request.url()); });
  await page.evaluate(() => { window.resumeLoads = 0; document.addEventListener("load", (event) => { if (event.target.tagName === "IMG") window.resumeLoads++; }, true); });

  await setVisibility(page, "hidden");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:app-state", { detail: { isActive: false } })));
  await page.waitForTimeout(BACKGROUND_SETTLE_MS);
  await setVisibility(page, "visible");
  await page.evaluate(() => { window.dispatchEvent(new CustomEvent("noyau:app-state", { detail: { isActive: true } })); window.dispatchEvent(new Event("noyau:network-return")); window.dispatchEvent(new Event("focus")); });
  // Covers the dashboard poll (5 s) that follows the return.
  await page.waitForTimeout(DASHBOARD_POLL_WINDOW_MS);

  const after = await sameLogos(page, selector);
  expect(after).toEqual(sources.map((src, index) => ({ tag: String(index), src, shown: true })));
  expect(await page.evaluate(() => window.resumeLoads)).toBe(0);
  expect(requests).toEqual([]);
});

for (const theme of ["noyau", "light"]) for (const [device, viewport] of [["bureau", { width: 1280, height: 800 }], ["telephone", { width: 390, height: 844 }]]) {
  test(`ergonomics of the cover and lock above the app (${device}, ${theme})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(`/e2e/resume-logos.html?theme=${theme}&lock=1`);
    const lock = page.locator(".biometric-lock");
    // The fixture's first attempt is cancelled, so the sensor button offers a retry.
    await expect(lock.getByRole("button", { name: "Réessayer avec Face ID" })).toBeVisible();
    // Opaque full-screen layer: nothing of the app shows around it.
    const box = await lock.boundingBox();
    expect(box).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
    expect(await auditUi(page, { scope: ".biometric-lock" })).toEqual([]);
    await page.screenshot({ path: shotPath(`resume-lock-${device}-${theme}.png`) });
  });
}
