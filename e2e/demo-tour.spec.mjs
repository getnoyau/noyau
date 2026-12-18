// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { onPageError } from "./helpers/page-errors.mjs";

// Let the tour card settle before the audit; waiting for every animation lets the tour auto-advance.
const TOUR_STEP_SETTLE_MS = 400;

// Guided tour of the public demo (apps/web/src/demo/demo-tour.js): each step lights its element, the card passes the audit.

// Step 4: the exchange room receives the simulated messages (question, answer, delegated review) as the step goes.
async function expectAgentsTalking(page) {
  await expect(page.locator(".amap-room")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".amap-exchange").filter({ hasText: "pagination est en ligne" })).toHaveCount(1, { timeout: 8_000 });
  await expect(page.locator(".amap-exchange").filter({ hasText: "Je te délègue la relecture" })).toHaveCount(1, { timeout: 8_000 });
}

// Step 5: the broken service is centered, in error, then turns green once repaired by the agent.
async function expectServiceRepaired(page) {
  const node = page.locator(".amap-node.selected");
  await expect(node).toHaveClass(/\berr\b/, { timeout: 15_000 });
  await expect(node).toHaveClass(/\bok\b/, { timeout: 9_000 });
}
for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`guided tour, ${label}, ${theme} theme`, async ({ page }) => {
      test.setTimeout(180_000);
      const errors = [];
      onPageError(page, (error) => errors.push(String(error)));
      await page.setViewportSize(viewport);
      await page.goto(`/?demo=1&tour=1${theme === "light" ? "&theme=light" : ""}`);
      const card = page.locator(".demo-tour");
      await card.waitFor({ timeout: 60_000 });
      for (let step = 1; step <= 7; step += 1) {
        await expect(card.locator("header span")).toHaveText(`${step} sur 7`);
        if (step === 4) await expectAgentsTalking(page);
        else if (step === 5) await expectServiceRepaired(page);
        else if (step < 7) await expect(page.locator(".demo-tour-spot")).toHaveCount(1, { timeout: 8_000 });
        await page.waitForTimeout(TOUR_STEP_SETTLE_MS);
        expect(await auditUi(page, { scope: ".demo-tour" }), `step ${step}`).toEqual([]);
        if (step < 7) await card.locator(".next").click();
      }
      await card.locator(".x").click();
      await expect(card).toHaveCount(0);
      await expect(page.locator(".demo-tour-spot")).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
}

test.describe("in English", () => {
  test.use({ locale: "en-US" });
  test("guided tour EN, phone: text without QR code, nothing overflows", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?demo=1&tour=1");
    const card = page.locator(".demo-tour");
    await card.waitFor({ timeout: 60_000 });
    await expect(card.locator("h2")).toHaveText("Quota hit? Auto-switch with shared memory");
    // Demo data in English too: the lit element is the EN text.
    await expect(page.locator(".demo-tour-spot")).toContainText("Claude quota reached", { timeout: 8_000 });
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
    await card.locator(".next").click();
    await expect(card.locator("h2")).toHaveText("All your AI engines in one cockpit");
    await card.locator(".next").click();
    await card.locator(".next").click();
    await expect(page.locator(".amap-exchange").filter({ hasText: "Is the pagination docs page live?" })).toHaveCount(1, { timeout: 15_000 });
    await card.locator(".next").click();
    await expect(card.locator("h2")).toHaveText("Your whole machine on one map");
    await expect(page.locator(".amap-node.selected.err")).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
    for (let step = 5; step < 7; step += 1) await card.locator(".next").click();
    await expect(card.locator("p")).toContainText("You're already there");
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
  });
});

// The banner exists only in the static demo (VITE_NOYAU_DEMO=1): DEMO_URL=http://127.0.0.1:<port> of a vite started that way.
test("the demo banner starts the tour", async ({ context }) => {
  test.skip(!process.env.DEMO_URL, "DEMO_URL missing: no static demo to test");
  test.setTimeout(120_000);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    // A started tour is remembered for the tab's session and no longer offered: a new tab per viewport.
    // Reusing the tab fails in WebKit and Firefox: the running tour changes the URL and aborts the next goto.
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    await page.goto(`${process.env.DEMO_URL}/`);
    const banner = page.locator(".demo-banner");
    if (viewport.width <= 720) {
      // Phone: folded edge tab first; the pill opens beside it, clear of the greeting.
      const tab = page.locator(".demo-tab");
      await tab.waitFor({ timeout: 60_000 });
      await expect(banner).toHaveCount(0);
      expect(await auditUi(page, { scope: ".demo-tab", touchMin: 36 })).toEqual([]);
      await tab.click();
      await expect(banner).toBeVisible();
      await waitForAnimations(page);
      const [pill, anchor, greeting] = [await banner.boundingBox(), await tab.boundingBox(), await page.locator("h1").first().boundingBox()];
      expect(pill.x + pill.width).toBeLessThanOrEqual(anchor.x);
      expect(pill.y >= greeting.y + greeting.height || pill.y + pill.height <= greeting.y).toBe(true);
      expect(await auditUi(page, { scope: ".demo-banner", touchMin: 36 })).toEqual([]);
    } else {
      await banner.waitFor({ timeout: 60_000 });
      expect(await auditUi(page, { scope: ".demo-banner" })).toEqual([]);
    }
    await banner.locator("button.tour").click();
    await expect(page.locator(".demo-tour header span")).toHaveText("1 sur 7");
    await expect(banner).toBeHidden();
    await page.close();
  }
});

// Reduced motion: the live map keeps the messages but no animated packets or scrolling progress bar.
test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("guided tour without map animation", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo=1&tour=1");
    const card = page.locator(".demo-tour");
    await card.waitFor({ timeout: 60_000 });
    await card.locator(".next").click();
    await card.locator(".next").click();
    await expect(card.locator("header span")).toHaveText("3 sur 7");
    await expect(page.locator(".amap-room-links .amap-packet").first()).toBeAttached({ timeout: 10_000 });
    for (const packet of await page.locator(".amap-room-links .amap-packet").all()) await expect(packet).toBeHidden();
    expect(await page.locator(".amap-room-links line.live").evaluateAll((lines) => lines.map((line) => getComputedStyle(line).animationName))).not.toContain("amap-flow");
    expect(await card.locator(".bar i").evaluate((bar) => getComputedStyle(bar).animationName)).toBe("none");
  });
});
