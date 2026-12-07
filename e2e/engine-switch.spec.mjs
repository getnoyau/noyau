// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const SHOTS = ".data/e2e-results/engine-switch";
const card = (page, name) => page.locator(`[data-case="${name}"] .nysc-card`);

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.setViewportSize(DESKTOP_VIEWPORT);
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`switch cards pass the audit at ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize(width === 390 ? PHONE_VIEWPORT : DESKTOP_VIEWPORT);
    await page.goto(`/e2e/engine-switch.html?theme=${theme}`);
    await expect(page.locator(".nysc-card")).toHaveCount(6);
    expect(await auditUi(page, { scope: "main" })).toEqual([]);
    await page.screenshot({ path: `${SHOTS}-${width}-${theme}.png`, fullPage: true });
  });
}

test("an automatic switch shows both models, the context passed on and why", async ({ page }) => {
  await page.goto("/e2e/engine-switch.html");
  const auto = card(page, "auto");
  await expect(auto.locator(".nysc-pill")).toHaveText("Automatic switch");
  await expect(auto.locator("time")).toBeVisible();
  await expect(auto.locator(".nysc-tile.is-from")).toContainText("Codex");
  await expect(auto.locator(".nysc-tile.is-from")).toContainText("gpt-5.5 · OpenAI");
  await expect(auto.locator(".nysc-tile.is-to")).toContainText("claude-opus-5-5 · Anthropic");
  await expect(auto.locator(".nysc-carried")).toHaveText("Full context passed on (~61K tokens)");
  await expect(auto.locator(".nysc-note")).toHaveText("Codex ran out of quota. The conversation carried on with Claude, context kept.");
  await expect(card(page, "manual").locator(".nysc-pill")).toHaveText("Engine switched");
  await expect(card(page, "manual").locator(".nysc-carried")).toHaveText("Summary passed on (~3.1K tokens)");
  await expect(card(page, "blind").locator(".nysc-carried")).toHaveClass(/is-warning/);
  await expect(card(page, "account").locator(".nysc-tile.is-from b")).toHaveText("Main account");
  await expect(card(page, "account").locator(".nysc-tile.is-to b")).toHaveText("Work Max");
  await expect(card(page, "account").locator(".nysc-carried")).toHaveText("Same conversation, picked up where it stopped");
  await expect(card(page, "legacy").locator(".nysc-carried")).toHaveCount(0);
});

test("the quota proposal offers the target and switches on click", async ({ page }) => {
  await page.goto("/e2e/engine-switch.html");
  const proposal = page.locator(".nysc-card.is-proposal");
  await expect(proposal).toHaveAttribute("role", "alert");
  await expect(proposal.locator(".nysc-tile.is-to")).toContainText("Antigravity");
  await expect(proposal.locator(".nysc-detail")).toHaveText("Claude 5-hour limit reached. Resets at 17:45.");
  await proposal.getByRole("button", { name: "Switch to Antigravity" }).click();
  await proposal.getByRole("button", { name: "Switch to the other account" }).click();
  expect(await page.evaluate(() => window.calls)).toEqual([["migrate", "antigravity"], ["account"]]);
});

test("non-developer profiles read no model ids or token counts", async ({ page }) => {
  await page.goto("/e2e/engine-switch.html?persona=builder");
  const auto = card(page, "auto");
  await expect(auto.locator(".nysc-tile.is-to small")).toHaveText("Anthropic");
  await expect(auto.locator(".nysc-carried")).toHaveText("The whole conversation was passed on");
  await expect(page.locator("main")).not.toContainText("tokens");
});

test("phone: tiles side by side, stacked only on very narrow screens, 40 px buttons", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto("/e2e/engine-switch.html");
  const auto = card(page, "auto");
  const tiles = async () => [await auto.locator(".nysc-tile.is-from").boundingBox(), await auto.locator(".nysc-tile.is-to").boundingBox()];
  let [from, to] = await tiles();
  expect(Math.abs(to.y - from.y)).toBeLessThan(2);
  await page.setViewportSize({ width: 320, height: 700 });
  [from, to] = await tiles();
  expect(to.y).toBeGreaterThan(from.y + from.height);
  await page.setViewportSize(PHONE_VIEWPORT);
  for (const button of await page.locator(".nysc-button").all()) expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(40);
});
