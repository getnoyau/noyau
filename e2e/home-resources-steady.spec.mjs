// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// WebKit gives up the place of a page scrolled to its end as soon as a block leaves it, even for an instant: only its own engine shows it.
test.use({ browserName: "webkit", serviceWorkers: "block", locale: "en-US" });

const card = (page) => page.locator(".resources-panel:visible");
const POLL_MS = 8000;

// The demo answers fetch inside the page: this stands in front of it. window.__answer: "wait", "error" or "data".
const holdAnswers = (page) => page.addInitScript(() => {
  window.__answer = "wait";
  let real = window.fetch;
  const front = async (input, init) => {
    if (!String(input?.url || input).includes("/api/system/resources")) return real(input, init);
    while (window.__answer === "wait") await new Promise((resolve) => setTimeout(resolve, 20));
    if (window.__answer === "error") return new Response(JSON.stringify({ error: "ps did not answer" }), { status: 500, headers: { "content-type": "application/json" } });
    return real(input, init);
  };
  Object.defineProperty(window, "fetch", { configurable: true, get: () => front, set: (next) => { real = next; } });
});

for (const [width, height] of [[1280, 700], [390, 844]]) {
  test(`${width} px: at the end of the home, nothing moves when the figures arrive, fail or come back`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await seedStorage(page, { demo: true });
    await holdAnswers(page);
    await page.goto("/?demo=1&lang=en");
    await expect(card(page).locator(".nysk-bar").first()).toBeVisible();
    // Everything else of the home is there: only the card changes from here on.
    await page.clock.runFor(2000);
    const place = () => page.evaluate(() => {
      const box = [...document.querySelectorAll(".resources-panel")].find((element) => element.offsetParent).getBoundingClientRect();
      return { y: Math.round(scrollY), page: document.scrollingElement.scrollHeight, top: Math.round(box.top), bottom: Math.round(box.bottom) };
    });
    await page.evaluate(() => { document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight; });
    const before = await place();
    expect(before.y, "the page is long enough to be scrolled").toBeGreaterThan(100);
    const answer = async (kind) => { await page.evaluate((next) => { window.__answer = next; }, kind); await page.clock.runFor(POLL_MS + 1000); };

    await answer("error");
    await expect(card(page).getByRole("alert")).toContainText("The machine's resources could not be read");
    expect(await place(), "the first reading fails").toEqual(before);
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await page.screenshot({ path: `.data/home-resources/steady-${width}-unread.png` });

    await answer("data");
    await expect(card(page).locator(".nyres-curve polyline")).toHaveCount(1);
    expect(await place(), "the figures arrive").toEqual(before);

    await answer("error");
    await expect(card(page)).toContainText("The last reading failed.");
    expect(await place(), "a later reading fails").toEqual(before);
    expect(await auditUi(page, { scope: ".resources-panel" })).toEqual([]);
    await page.screenshot({ path: `.data/home-resources/steady-${width}-stale.png` });

    await answer("data");
    await expect(card(page)).not.toContainText("The last reading failed.");
    expect(await place(), "the server is back").toEqual(before);
  });

  test(`${width} px: at the end of the home, the first figures replace the skeleton in place`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedStorage(page, { demo: true });
    await holdAnswers(page);
    await page.goto("/?demo=1&lang=en");
    await expect(card(page).locator(".nysk-bar").first()).toBeVisible();
    await expect(page.locator("text=54 °C").first()).toBeVisible();
    await page.evaluate(() => { document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight; });
    const y = await page.evaluate(() => scrollY);
    await page.evaluate(() => { window.__answer = "data"; });
    await expect(card(page).locator(".nyres-curve polyline")).toHaveCount(1);
    expect(await page.evaluate(() => scrollY)).toBe(y);
  });
}
