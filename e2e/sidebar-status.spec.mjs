// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { routeSidebarFixture, sidebarFixture } from "./helpers/sidebar-fixture.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const SHOTS = process.env.SIDEBAR_CAPTURE;
const QUESTION = "Should the small widget show the quota as well as the number of agents at work?";
const window5h = (remainingPercent) => ({ label: "5 h", windowMinutes: 300, remainingPercent });
const QUOTAS = { claude: { fiveHour: { remainingPercent: 64 }, sevenDay: { remainingPercent: 81 } }, codex: { windows: [window5h(8)] }, antigravity: { windows: [window5h(90)] } };

async function open(page, { width = 1280, height = 900, theme = "noyau", quotas = QUOTAS, assistants = {}, asking = true } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript((value) => localStorage.setItem("noyau:theme", value), theme);
  const data = sidebarFixture(Date.now(), { theme });
  const byName = (name) => data.sessions.find((session) => session.name === name);
  byName("Articles de lancement").activityAt = new Date(Date.now() - 60_000).toISOString();
  const ask = (name, kind, text, minutes) => ({ sessionId: byName(name).id, name, kind, text, at: new Date(Date.now() - minutes * 60_000).toISOString() });
  const state = { inbox: asking ? [ask("Tests de bout en bout", "prompt", "Run npm publish?", 12), ask("Widgets iOS", "question", QUESTION, 3)] : [] };
  await routeSidebarFixture(page, data);
  await page.route("**/api/sessions", (route) => route.fulfill({ json: { sessions: data.sessions, quotas, assistants } }));
  await page.route("**/api/inbox", (route) => route.fulfill({ json: { items: state.inbox } }));
  await page.goto("/");
  if (width >= 760) await expect(page.locator(".ny-agent-nav [data-thread-id]").first()).toBeVisible();
  return { state, byName };
}

const card = (page) => page.getByTestId("sidebar-waiting").filter({ visible: true });
const gauge = (page) => page.getByTestId("sidebar-quota").filter({ visible: true });

test("the gauge shows what is left on each enabled engine and opens the quota view", async ({ page }) => {
  await open(page, { assistants: { antigravity: false } });
  await expect(gauge(page).locator(".nysb-engine b")).toHaveText(["64%", "8%"]);
  await expect(gauge(page).locator(".nysb-engine").nth(1)).toHaveClass(/is-critical/);
  // The visible text names the button, also when a short screen hides the engine names.
  for (const height of [900, 640]) {
    await page.setViewportSize({ width: 1280, height });
    await expect(gauge(page)).toHaveAccessibleName(/^Quota left\s*Claude\s*64%\s*Codex\s*8%$/);
  }
  await gauge(page).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("no reading, no gauge", async ({ page }) => {
  await open(page, { quotas: {} });
  await expect(card(page)).toBeVisible();
  await expect(gauge(page)).toHaveCount(0);
});

test("an agent's ring tells working, waiting and finished just now apart", async ({ page }) => {
  const { byName } = await open(page);
  const dot = (name) => page.locator(`.ny-agent-nav [data-thread-id="${byName(name).id}"] .ny-state-dot`);
  await expect(dot("Landing page")).toHaveClass(/working/);
  await expect(dot("Landing page")).toHaveCSS("animation-name", "nysb-turn");
  await expect(dot("Tests de bout en bout")).toHaveClass(/waiting/);
  await expect(dot("Articles de lancement")).toHaveClass(/done/);
  await expect(dot("Articles de lancement")).toHaveAttribute("aria-label", "Finished just now");
  await expect(dot("Synchro hors ligne")).not.toHaveClass(/done/);
});

test("the card shows the latest ask, opens its agent and hides when nothing waits", async ({ page }) => {
  const { state } = await open(page);
  await expect(card(page).locator("strong")).toHaveText("Widgets iOS");
  await card(page).getByRole("button", { name: "Answer: Widgets iOS" }).click();
  // On screen now: the card moves on to the next agent.
  await expect(card(page).locator("strong")).toHaveText("Tests de bout en bout");
  state.inbox = [];
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:inbox-refresh")));
  await expect(card(page)).toHaveCount(0);
});

test("the cross clears the request from the card and it stays cleared", async ({ page }) => {
  await open(page);
  await expect(card(page).locator("strong")).toHaveText("Widgets iOS");
  await card(page).getByRole("button", { name: "Dismiss: Widgets iOS" }).click();
  await expect(card(page).locator("strong")).toHaveText("Tests de bout en bout");
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:inbox-refresh")));
  await expect(card(page).locator("strong")).toHaveText("Tests de bout en bout");
  await card(page).getByRole("button", { name: "Dismiss: Tests de bout en bout" }).click();
  await expect(card(page)).toHaveCount(0);
});

test("the card is one line and unfolds the whole question on a click", async ({ page }) => {
  await open(page);
  expect((await card(page).boundingBox()).height).toBeLessThanOrEqual(40);
  const line = card(page).locator(".nysb-ask");
  await expect(line).toHaveAttribute("aria-expanded", "false");
  await line.click();
  await expect(line).toHaveAttribute("aria-expanded", "true");
  await expect(card(page).locator("p")).toHaveText(QUESTION);
  await expect(card(page).locator(".nysb-title b")).toHaveText("2");
  await waitForAnimations(page);
  if (SHOTS) await page.locator(".ny-sidebar").screenshot({ path: `${SHOTS}/final-1280-expanded.png` });
  expect(await auditUi(page, { scope: ".nysb-status" })).toEqual([]);
  await line.click();
  await expect(card(page).locator("p")).toHaveCount(0);
});

test("the request on the card is not repeated in For you", async ({ page }) => {
  const { state, byName } = await open(page);
  const attention = page.locator('[data-thread-lane="attention"]');
  await expect(card(page)).toBeVisible();
  await expect(page.locator(`.ny-agent-nav [data-thread-id="${byName("Widgets iOS").id}"]`)).toHaveCount(0);
  await expect(attention.locator("[data-thread-id]")).toHaveCount(3);
  await expect(attention.locator(".ny-lane-head b")).toHaveText("3");
  state.inbox = [];
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:inbox-refresh")));
  await expect(attention.locator("[data-thread-id]")).toHaveCount(4);
});

test("the request stays in For you when the card could not be downloaded", async ({ page }) => {
  await page.route(/\/shell\/sidebar-status\.jsx/, (route) => route.abort());
  const { byName } = await open(page);
  await expect(page.locator(`.ny-agent-nav [data-thread-id="${byName("Widgets iOS").id}"]`)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("a share waiting on the device opens its sheet, now downloaded on demand", async ({ page }) => {
  await page.route("**/share-seed", (route) => route.fulfill({ contentType: "text/html", body: "seed" }));
  await page.goto("/share-seed");
  await page.evaluate(async () => {
    const manifest = { id: "share-1", createdAt: Date.now(), subject: "", text: "Shared text", url: "", files: [] };
    await (await caches.open("share-inbox")).put("/share-inbox/share-1/manifest", new Response(JSON.stringify(manifest), { headers: { "content-type": "application/json" } }));
  });
  await open(page);
  await expect(page.getByRole("dialog").getByText("Shared text")).toBeVisible();
});

test("1280x800: one line each, and the projects stay on screen", async ({ page }) => {
  await open(page, { height: 800 });
  await expect(card(page)).toBeVisible();
  await waitForAnimations(page);
  if (SHOTS) await page.locator(".ny-sidebar").screenshot({ path: `${SHOTS}/final-1280-800.png` });
  expect((await card(page).boundingBox()).height).toBeLessThanOrEqual(40);
  expect((await gauge(page).boundingBox()).height).toBeLessThanOrEqual(40);
  const room = await page.locator(".ny-agent-nav").evaluate((list) => list.getBoundingClientRect().bottom - list.querySelector(".ny-group-head").getBoundingClientRect().bottom);
  expect(room).toBeGreaterThanOrEqual(0);
  // Long lanes fold above the projects and open on demand.
  const working = page.locator('[data-thread-lane="working"]');
  await expect(working.locator("[data-thread-id]")).toHaveCount(2);
  await expect(working.locator(".ny-lane-head b")).toHaveText("4");
  await working.locator(".ny-group-more").click();
  await expect(working.locator("[data-thread-id]")).toHaveCount(4);
});

for (const theme of ["noyau", "light"]) {
  for (const height of [900, 640]) test(`desktop audit ${theme} ${height}`, async ({ page }) => {
    await open(page, { theme, height });
    await expect(card(page)).toBeVisible();
    await waitForAnimations(page);
    if (SHOTS) await page.locator(".ny-sidebar").screenshot({ path: `${SHOTS}/final-1280-${height}-${theme}.png` });
    expect(await auditUi(page, { scope: ".ny-sidebar" })).toEqual([]);
  });
  test(`tablet audit ${theme}`, async ({ page }) => {
    await open(page, { theme, width: 768, height: 1024 });
    await expect(card(page)).toBeVisible();
    await waitForAnimations(page);
    if (SHOTS) await page.locator(".ny-sidebar").screenshot({ path: `${SHOTS}/final-768-${theme}.png` });
    expect(await auditUi(page, { scope: ".ny-sidebar", anatomy: true })).toEqual([]);
    const plus = await page.locator(".nysb-add").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return [box.right, box.width, box.height]; }));
    expect(plus).toEqual([[plus[0][0], 40, 40], [plus[0][0], 40, 40]]);
  });
  test(`phone menu audit ${theme}`, async ({ page }) => {
    await open(page, { theme, width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu", exact: true }).first().click();
    await expect(card(page)).toBeVisible();
    await expect(gauge(page)).toBeVisible();
    await waitForAnimations(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/final-390-${theme}.png` });
    expect(await auditUi(page, { scope: ".nysb-status" })).toEqual([]);
    await gauge(page).click();
    // Over the menu, not behind it: the middle of the view is what a finger would touch.
    const stats = page.locator(".ny-modal").filter({ hasNot: page.getByTestId("sidebar-quota") });
    await expect(stats).toBeVisible();
    await waitForAnimations(page);
    expect(await stats.evaluate((node) => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); })).toBe(true);
    if (SHOTS) { await waitForAnimations(page); await page.screenshot({ path: `${SHOTS}/final-390-quota-${theme}.png` }); }
  });
}
