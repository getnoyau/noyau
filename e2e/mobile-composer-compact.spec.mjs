// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Observe whether the draft remains expanded after blur.
const DRAFT_BLUR_OBSERVATION_MS = 400;
// Allow delayed translations to load before checking for leaks.
const TRANSLATION_LOAD_WAIT_MS = 800;

// Phone: one-line composer at rest, full toolbar on focus or with a draft; thread header at its natural height.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { demo: true });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await expect(page.locator(".agent-chat-compose")).toBeVisible();
});

test("compact composer at rest, full on touch", async ({ page }) => {
  const form = page.locator(".agent-chat-compose");
  const field = form.locator("textarea");
  await expect(form).toHaveClass(/\bidle\b/);
  expect((await form.boundingBox()).height).toBeLessThan(64);
  await expect(form.getByRole("button", { name: "Plus d’outils" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Dicter un message" })).toBeVisible();
  // Agent at work and empty draft: the round stop button stands in for Send (mockup 06).
  await expect(form.getByRole("button", { name: "Arrêter la réponse" })).toBeVisible();
  await expect(form.locator(".agent-chat-attach")).toBeHidden();

  await field.tap();
  await expect(form).not.toHaveClass(/\bidle\b/);
  await expect(form.locator(".agent-chat-attach")).toBeVisible();
  expect((await form.boundingBox()).height).toBeGreaterThan(80);

  // A draft keeps the toolbar open even without focus.
  await field.fill("Pense au mode sombre");
  await expect(form.getByRole("button", { name: "Envoyer" })).toBeVisible();
  await page.locator(".agent-chat-feed").tap({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(DRAFT_BLUR_OBSERVATION_MS);
  await expect(form).not.toHaveClass(/\bidle\b/);

  await field.fill("");
  await page.locator(".agent-chat-feed").tap({ position: { x: 20, y: 20 } });
  await expect(form).toHaveClass(/\bidle\b/);
});

test("tools open from the collapsed composer", async ({ page }) => {
  const form = page.locator(".agent-chat-compose");
  await expect(form).toHaveClass(/\bidle\b/);
  await form.getByRole("button", { name: "Plus d’outils" }).tap();
  await expect(page.getByRole("dialog", { name: "Outils du message" })).toBeVisible();
  await expect(form).not.toHaveClass(/\bidle\b/);
});

test("the thread name fits in the header despite the PR chip", async ({ page }) => {
  const geom = await page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    return { bar: box(".terminal-toolbar"), name: box(".terminal-identity strong"), sub: box(".terminal-identity small") };
  });
  expect(geom.name.top).toBeGreaterThanOrEqual(geom.bar.top);
  expect(geom.sub.bottom).toBeLessThanOrEqual(geom.bar.bottom);
  expect(geom.sub.height).toBeLessThan(24);
});

test.describe("anglais", () => {
  test.use({ locale: "en-US" });
  test("no French in interface labels", async ({ page }) => {
    await seedStorage(page, { lang: "en" });
    await page.goto("/?demo=1&view=projects");
    await expect(page.getByText(/\b0 modules\b/).first()).toBeVisible();
    await page.goto("/?demo=1");
    await expect(page.locator(".content")).toBeVisible();
    await page.waitForTimeout(TRANSLATION_LOAD_WAIT_MS);
    const leaks = await page.evaluate(() => [...document.querySelectorAll("[title],[aria-label]")]
      .map((el) => `${el.getAttribute("title") || ""} ${el.getAttribute("aria-label") || ""}`)
      .filter((text) => /\bdans \d|\d j \d|\bFermer\b|Ventilo|Coque|Dicter|Description :/.test(text)));
    expect(leaks).toEqual([]);
  });
});
