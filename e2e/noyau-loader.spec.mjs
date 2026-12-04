// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { mockApi, profile } from "./helpers/shell-fixtures.mjs";

// Conversation loading: animated Noyau logo (B2 « Orbite ») centered, discreet label, then the orbits settle and fade out.
const SHOTS = process.env.LOADER_SHOTS;

for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
  test(`conversation loading, animated logo (${theme}, ${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureConversationDelay = 1500; });
    await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
    const loading = page.getByRole("status", { name: "Chargement de la conversation…" });
    await expect(loading).toBeVisible();
    await expect(loading.locator(".ny-loader svg")).toBeVisible();
    // « Orbite » loop: rotation, orbits, trail (48 px ≥ 32) and core animated while waiting.
    const parts = await page.evaluate(() => [...new Set(document.getAnimations().filter((a) => a.effect?.target?.closest?.(".ny-loader")).map((a) => a.effect.target.dataset.part || a.effect.target.parentElement.dataset.part))]);
    expect(parts).toEqual(expect.arrayContaining(["spin", "turn", "core", "halo", "orbits"]));
    // Audit limited to the loading block: touch targets of the thread bar belong to another workstream.
    expect(await auditUi(page, { scope: ".ny-loading", touchMin: width < 760 ? 40 : 36 })).toEqual([]);
    // Centred on the conversation column, not under the « Demandes » bar when it is open.
    const centre = await page.evaluate(() => {
      const box = (sel) => document.querySelector(sel)?.getBoundingClientRect();
      const logo = box(".ny-loading .ny-loader"), feed = box(".agent-chat-feed");
      return { logo: logo.x + logo.width / 2, feed: feed.x + feed.width / 2 };
    });
    expect(Math.abs(centre.logo - centre.feed)).toBeLessThan(4);
    if (SHOTS) await page.screenshot({ path: shotPath(`conversation-loading-${theme}-${width}.png`, SHOTS) });
    await expect(page.locator(".ny-loading.is-done")).toBeVisible();
    await expect(page.locator(".agent-chat-feed").getByText("Ancien prompt").first()).toBeVisible();
    await expect(page.locator(".ny-loading")).toHaveCount(0);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.(".ny-loader")).length)).toBe(0);
  });
}

test("exact end: the orbits settle on the static logo", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureConversationDelay = 1300; });
  await page.goto("/e2e/agent-conversation-themed.html");
  await expect(page.locator(".ny-loading.is-done")).toBeVisible();
  // Last frame of the end (end animations run to completion), read before their removal: rotation at a multiple of 180°, scales 1, strokes filled, trail, halo and glint off.
  const end = await page.evaluate(() => {
    const svg = document.querySelector(".ny-loading .ny-loader svg");
    svg.getAnimations({ subtree: true }).filter((a) => a.effect.getTiming().iterations !== Infinity).forEach((a) => a.finish());
    const m = (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform === "none" ? undefined : getComputedStyle(el).transform);
    const angle = (el) => Math.atan2(m(el).b, m(el).a) * 180 / Math.PI;
    const q = (sel) => svg.querySelector(sel);
    const turns = [0, 1].map((i) => angle(q(`[data-part="turn"][data-arc="${i}"]:not([data-lag])`)) + angle(q('[data-part="spin"]')));
    return {
      turns: turns.map((a) => { const r = ((a % 180) + 180) % 180; return +Math.min(r, 180 - r).toFixed(2); }),
      core: +m(q('[data-part="core"]')).a.toFixed(2), orbits: +m(q('[data-part="orbits"]')).a.toFixed(2),
      offsets: [...svg.querySelectorAll('[data-part="arc"]')].map((p) => Math.round(parseFloat(getComputedStyle(p).strokeDashoffset))),
      trail: +getComputedStyle(q('[data-part="trail"]')).opacity, flash: +getComputedStyle(q('[data-part="flash"]')).opacity, halo: +getComputedStyle(q('[data-part="halo"]')).opacity,
    };
  });
  expect(end).toEqual({ turns: [0, 0], core: 1, orbits: 1, offsets: [0, 0], trail: 0, flash: 0, halo: 0 });
  await expect(page.locator(".ny-loading")).toHaveCount(0);
});

test("below 32 px, no trail or halo", async ({ page }) => {
  await page.goto("/e2e/agent-conversation-themed.html");
  const html = await page.evaluate(async () => {
    const { souffleMarkSvg } = await import("/src/noyau-souffle.js");
    return souffleMarkSvg({ detail: false });
  });
  expect(html).not.toContain("data-lag");
  expect(html).not.toContain('data-part="halo"');
});

test("reduced motion: no rotation or stroke, only the core pulses", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureConversationDelay = 1200; });
  await page.goto("/e2e/agent-conversation-themed.html");
  await expect(page.locator(".ny-loader")).toBeVisible();
  const parts = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.(".ny-loader")).map((a) => a.effect.target.dataset.part));
  expect([...new Set(parts)]).toEqual(["core"]);
  await expect(page.locator(".agent-chat-feed").getByText("Ancien prompt").first()).toBeVisible();
  await expect(page.locator(".ny-loading")).toHaveCount(0);
});

test("instant loading: no closing animation that delays the thread", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); });
  await page.goto("/e2e/agent-conversation-themed.html");
  await expect(page.locator(".agent-chat-feed").getByText("Ancien prompt").first()).toBeVisible();
  await expect(page.locator(".ny-loading")).toHaveCount(0);
});

// App startup: the CSS pre-start in index.html hands over to the JS logo in the same phase, then the curtain settles the orbits and fades out onto the home.
test.describe("startup", () => {
  test.use({ serviceWorkers: "block", locale: "fr-FR" });
  for (const theme of ["noyau", "light"]) for (const width of [1280, 390]) {
    test(`startup screen (${theme}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      await page.addInitScript((value) => {
        localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value);
        // Phase of the CSS pre-start loop, read before React replaces it.
        document.addEventListener("DOMContentLoaded", () => { window.__prebootStart = document.querySelector('.preboot svg [data-part="core"]')?.getAnimations()[0]?.startTime; });
      }, theme);
      await mockApi(page, { profile: { ...profile, theme } });
      await page.route("**/api/auth/session", async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.fallback(); });
      await page.goto("/");
      const boot = page.locator(".boot:not(.boot-curtain) .boot-content");
      await expect(boot.locator(".ny-loader svg")).toBeVisible();
      await expect(boot.locator(".boot-step")).toBeVisible();
      // Invisible handover: the JS logo picks up exactly the CSS loop phase (same start on the same clock), with no fade-in.
      const handover = await page.evaluate(() => {
        const anims = document.querySelector(".boot:not(.boot-curtain) .ny-loader svg").getAnimations({ subtree: true });
        return { pre: window.__prebootStart, starts: [...new Set(anims.map((a) => a.startTime))], fadeIn: anims.some((a) => a.effect.target.tagName === "svg") };
      });
      expect(handover.pre).toEqual(expect.any(Number));
      expect(handover.starts).toEqual([handover.pre]);
      expect(handover.fadeIn).toBe(false);
      expect(await auditUi(page, { scope: ".boot", touchMin: width < 760 ? 40 : 36 })).toEqual([]);
      if (SHOTS) await page.screenshot({ path: shotPath(`boot-${theme}-${width}.png`, SHOTS) });
      await expect(page.locator(".boot-curtain")).toBeVisible();
      // The curtain plays the end (the orbits settle) from the current phase, not a frozen logo.
      expect(await page.evaluate(() => document.querySelector(".boot-curtain .ny-loader svg").getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
      await expect(page.locator(".content")).toBeVisible();
      await expect(page.locator(".boot-curtain")).toHaveCount(0);
    });
  }
});
