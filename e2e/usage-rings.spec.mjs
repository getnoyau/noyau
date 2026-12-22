// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

const SHOTS = ".data/e2e-results/usage-rings";
// Desktop: top bar. Phone: home header, next to the new button.
const trigger = (page, phone = false) => page.locator(phone ? ".ny-home-top .nyq-trigger" : ".ny-topbar .nyq-trigger");

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`usage rings and popover pass the audit at ${width} px (${theme})`, async ({ page }) => {
    await seedDemo(page, { theme, lang: "en" });
    await page.setViewportSize(width === 390 ? PHONE_VIEWPORT : DESKTOP_VIEWPORT);
    await page.goto(`/?demo=1${theme === "light" ? "&theme=light" : ""}`);
    const phone = width === 390;
    const button = trigger(page, phone);
    await expect(button).toBeVisible({ timeout: 15_000 });
    // Demo readings: Claude 64 %, Codex 58 % (its 7-day window), Antigravity 90 %.
    await expect(button.locator(".nyq-percent")).toHaveText("58%");
    await expect(button.locator(".nyq-ring")).toHaveCount(phone ? 1 : 3);
    // Only the dial turns a quarter: the engine logo inside stays upright.
    expect(await button.locator(".nyq-ring :not(.nyq-ring-dial, .nyq-ring-dial *)").evaluateAll((nodes) => nodes.filter((node) => getComputedStyle(node).transform !== "none").length)).toBe(0);
    expect(await auditUi(page, { scope: phone ? ".ny-home-top" : ".ny-topbar" })).toEqual([]);
    if (phone) await page.locator(".ny-home-top").screenshot({ path: `${SHOTS}-${width}-${theme}-row.png` });
    await button.click();
    const panel = page.locator(".nyq-panel");
    await expect(panel).toBeVisible();
    await expect(panel.locator(".nyq-trend svg")).toBeVisible();
    await waitForAnimations(panel, { subtree: false });
    expect(await auditUi(page, { scope: ".nyq-panel" })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-${width}-${theme}.png` });
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
}

test("popover lists each account with its windows, resets and percent", async ({ page }) => {
  await seedDemo(page, { lang: "en" });
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.goto("/?demo=1");
  await trigger(page).click();
  const panel = page.getByRole("dialog", { name: "LLM usage" });
  const codex = panel.locator(".nyq-account", { hasText: "Codex" });
  await expect(codex.locator(".nyq-window")).toHaveCount(2);
  await expect(codex).toContainText("5-hour window");
  await expect(codex).toContainText("7-day window");
  await expect(codex).toContainText("resets");
  await expect(codex.locator(".nyq-left")).toHaveText("58% left");
  await expect(codex.getByRole("meter").first()).toHaveAttribute("aria-valuenow", "72");
  await expect(panel.locator(".nyq-legend li").first()).toBeVisible();
});

test("non-developer profiles read plain words", async ({ page }) => {
  await seedDemo(page, { lang: "en", local: { "noyau:appearance": JSON.stringify({ persona: "builder" }) } });
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.goto("/?demo=1");
  await trigger(page).click();
  const panel = page.getByRole("dialog", { name: "AI usage" });
  await expect(panel).toContainText("This week");
  await expect(panel).toContainText("full again");
  await expect(panel).not.toContainText("tokens");
});
