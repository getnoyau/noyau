// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Settings > Accounts and engines: one ordered list of engines and accounts, used by new agents and quota switches.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const rowKeys = (card) => card.locator(".nysub-list > li").evaluateAll((rows) => rows.map((row) => row.dataset.key));

async function openDemo(browser, { width, theme = "dark", lang = "en" }) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, { theme, lang });
  await page.goto("/?demo=1&view=settings&section=moteurs");
  const card = page.locator("#abonnements");
  await expect(card.locator(".nysub-list > li")).toHaveCount(4, { timeout: 30_000 });
  return { context, page, card };
}

for (const width of [1280, 390]) for (const theme of ["dark", "light"]) {
  test(`priority list ${width} px ${theme}: audited, icons and quota rings`, async ({ browser }) => {
    const { context, page, card } = await openDemo(browser, { width, theme });
    const list = card.locator(".nysub-list");
    expect(await rowKeys(card)).toEqual(["codex:primary", "claude:demo-pro", "claude:demo-max", "antigravity"]);
    await expect(card.getByText("Order of use", { exact: true })).toBeVisible();
    await expect(list.locator(".nysub-grip .ny-engine-logo")).toHaveCount(4);
    await expect(list.getByRole("img", { name: "12% left" })).toHaveClass(/low/);
    await expect(list.getByRole("img", { name: "Quota unknown" })).toHaveCount(1);
    await expect(card.getByRole("button", { name: "Back to the default order" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Move Codex · This PC's usual account up" })).toBeDisabled();
    await list.scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: "#abonnements .nysub-list" })).toEqual([]);
    const box = await list.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: shotPath(`engine-priority-${width}-${theme}.png`, SHOTS), clip: { x: 0, y: Math.max(0, box.y - 60), width, height: Math.min(box.height + 120, 844) } });
    await context.close();
  });
}

test("reorder by buttons, keyboard and drag; toggle; reset to the default order", async ({ browser }) => {
  const { context, page, card } = await openDemo(browser, { width: 1280 });
  await card.getByRole("button", { name: "Move Claude · Max up" }).click();
  await expect(card.getByRole("status")).toHaveText("Order saved.");
  expect(await rowKeys(card)).toEqual(["codex:primary", "claude:demo-max", "claude:demo-pro", "antigravity"]);
  await card.getByRole("button", { name: "Move Codex · This PC's usual account down" }).click();
  expect(await rowKeys(card)).toEqual(["claude:demo-max", "codex:primary", "claude:demo-pro", "antigravity"]);
  // Keyboard: Space lifts, arrows move, Space drops.
  const grip = card.getByRole("button", { name: "Move Antigravity · This PC's Antigravity account", exact: true });
  await grip.focus();
  await page.keyboard.press("Space"); await page.keyboard.press("Home"); await page.keyboard.press("Space");
  await expect.poll(() => rowKeys(card)).toEqual(["antigravity", "claude:demo-max", "codex:primary", "claude:demo-pro"]);
  // Pointer: drag the last row's engine mark to the top.
  const from = await card.locator('[data-key="claude:demo-pro"] .nysub-grip').boundingBox();
  const to = await card.locator('[data-key="antigravity"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + from.width / 2, from.y + (to.y - from.y) * step / 8, { steps: 2 });
  await page.mouse.up();
  await expect.poll(() => rowKeys(card)).toEqual(["claude:demo-pro", "antigravity", "claude:demo-max", "codex:primary"]);
  const toggle = card.getByRole("switch", { name: "Use Claude · Max" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(card.locator('[data-key="claude:demo-max"]')).toHaveClass(/\boff\b/);
  await page.screenshot({ path: shotPath("engine-priority-custom-off.png", SHOTS), clip: { ...(await card.locator(".nysub-order-head").boundingBox()), height: 260, width: 680 } });
  await card.getByRole("button", { name: "Back to the default order" }).click();
  await expect.poll(() => rowKeys(card)).toEqual(["codex:primary", "claude:demo-pro", "claude:demo-max", "antigravity"]);
  await expect(card.getByRole("button", { name: "Back to the default order" })).toHaveCount(0);
  await context.close();
});

// Real server: the saved order and the toggles decide which engine a new agent without a named engine starts on.
test.describe("on a real server", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });
  let noyau;
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  });
  test.afterAll(async () => { await noyau?.stop(); });

  test("creation follows the order, skips a disabled row, and the order survives a reload", async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 } });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const create = async (name) => (await noyau.api(context, "POST", "/api/agent-tools/agents/create", { name, cwd: noyau.directory })).agent.assistant;
    const listed = await noyau.api(context, "GET", "/api/subscriptions");
    expect(listed.customOrder).toBe(false);
    expect(listed.items.map((item) => item.key)).toEqual(["codex:primary", "claude:primary"]);
    expect(await create("Default order")).toBe("codex");

    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=settings&section=moteurs`);
    const card = page.locator("#abonnements");
    await card.getByRole("button", { name: "Move Claude · This PC's usual account up" }).click();
    await expect(card.getByRole("status")).toHaveText("Order saved.");
    expect((await noyau.api(context, "GET", "/api/subscriptions")).items.map((item) => item.key)).toEqual(["claude:primary", "codex:primary"]);
    expect(await create("Claude first")).toBe("claude");

    await card.getByRole("switch", { name: "Use Claude · This PC's usual account" }).click();
    await expect(card.getByRole("switch", { name: "Use Claude · This PC's usual account" })).toHaveAttribute("aria-checked", "false");
    expect(await create("Claude off")).toBe("codex");
    // A named engine still wins over the order.
    expect((await noyau.api(context, "POST", "/api/agent-tools/agents/create", { name: "Named", assistant: "claude", engineStrict: true, cwd: noyau.directory })).agent.assistant).toBe("claude");

    // Real rows carry a hand-picked plan list: audited on a phone too.
    for (const [width, theme] of [[1280, "dark"], [390, "light"]]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate((value) => localStorage.setItem("noyau:theme", value), theme);
      await page.reload();
      await card.locator(".nysub-list").scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: "#abonnements" })).toEqual([]);
      const box = await card.boundingBox();
      await page.screenshot({ path: shotPath(`engine-priority-real-${width}-${theme}.png`, SHOTS), clip: { x: 0, y: Math.max(0, box.y + box.height - 420), width, height: 420 } });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await expect.poll(() => rowKeys(page.locator("#abonnements"))).toEqual(["claude:primary", "codex:primary"]);
    await page.locator("#abonnements").getByRole("button", { name: "Back to the default order" }).click();
    await expect.poll(async () => (await noyau.api(context, "GET", "/api/subscriptions")).customOrder).toBe(false);
    await context.close();
  });
});
