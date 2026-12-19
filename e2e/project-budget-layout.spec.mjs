// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Budget tab and project tab bar: one line per fact, aligned amounts, no blank or cut tab, with long names and amounts.
test.use({ serviceWorkers: "block", locale: "en-US" });

const expense = (id, name, amount, extra = {}) => ({ id, name, amount, cadence: "monthly", kind: "subscription", category: "AI & Models", billingDay: 5, notes: "", active: true, createdAt: "2026-01-01T00:00:00.000Z", ...extra });
const ITEMS = [
  expense("a", "ChatGPT Plus", 19, { notes: "OpenAI subscription" }),
  expense("b", "Claude Pro x2", 36, { billingDay: 10, notes: "Two seats (about €36 a month)" }),
  expense("c", "Hetzner Cloud", 25, { kind: "recurring", category: "Hosting / Cloud", billingDay: 1, notes: "Servers and cloud infrastructure" }),
  expense("d", "Observability platform for every production and staging region", 12345.67, { kind: "recurring", category: "Monitoring, tracing, logs and long-term retention", billingDay: 28, notes: "Renewed each quarter after the review with the infrastructure team and finance" }),
  expense("e", "Domain names", 120, { cadence: "yearly", kind: "recurring", category: "Domains", billingDay: 14 }),
  expense("f", "Design tool", 15, { active: false, category: "", billingDay: null }),
];

async function openProject(page, { width, theme, items = ITEMS }) {
  await page.setViewportSize({ width, height: 844 });
  await seedStorage(page, { lang: "en", theme });
  const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
  const project = { id: "project-test", name: "Atlas", profileId: "owner", canEdit: true, budget: { items } };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = {
      "/api/auth/session": { authenticated: true, profile },
      "/api/profiles": { profiles: [profile], activeProfileId: profile.id },
      "/api/sessions": { sessions: [], quotas: {}, assistants: {} },
      "/api/modules": { modules: [], proposals: [] },
      "/api/projects": { projects: [project] },
      "/api/todos": { todos: [], folders: [] },
      "/api/projects/project-test/tracking": { waiting: [] },
    }[path] || {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).click();
  await expect(page.locator(".pw-tabs")).toBeVisible();
}

const boxesOf = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => { const { left, right, top, bottom, height } = node.getBoundingClientRect(); return { left, right, top, bottom, height, center: (top + bottom) / 2 }; }));

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`budget tab at ${width}px, ${theme} theme`, async ({ page }) => {
    const isPhone = width === 390;
    await openProject(page, { width, theme });
    const bar = page.locator(".pw-tabs");

    // First tab at the bar's left padding, then the active tab fully visible between the fades.
    const [barBox] = await boxesOf(bar);
    const [firstTab] = await boxesOf(bar.locator("button").first());
    expect(Math.abs(firstTab.left - barBox.left)).toBeLessThanOrEqual(1);
    if (isPhone) await expect(bar).toHaveAttribute("data-more-end", "");
    await bar.getByRole("button", { name: "Budget", exact: true }).click();
    const card = page.locator(".project-budget");
    await expect(card).toBeVisible();
    const tabs = await bar.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const tab = node.querySelector('[aria-pressed="true"]').getBoundingClientRect();
      const fade = parseFloat(getComputedStyle(node).getPropertyValue("--ny-scroll-fade"));
      return {
        before: tab.left - box.left - (node.hasAttribute("data-more-start") ? fade : 0),
        after: box.right - tab.right - (node.hasAttribute("data-more-end") ? fade : 0),
        overflows: node.scrollWidth > node.clientWidth + 1,
        masked: getComputedStyle(node).maskImage.includes("gradient"),
      };
    });
    expect(tabs.before).toBeGreaterThanOrEqual(-1);
    expect(tabs.after).toBeGreaterThanOrEqual(-1);
    expect(tabs.masked).toBe(tabs.overflows);

    // Heading and every row line stay on one line; amounts share the name's line and one right edge.
    const [heading] = await boxesOf(card.locator("h3"));
    expect(heading.height).toBeLessThanOrEqual(24);
    const names = await boxesOf(card.locator(".project-budget-name"));
    const amounts = await boxesOf(card.locator(".project-budget-amount"));
    const metas = await boxesOf(card.locator(".project-budget-meta"));
    expect(names).toHaveLength(ITEMS.length);
    for (const [index, name] of names.entries()) {
      expect(Math.abs(name.center - amounts[index].center)).toBeLessThanOrEqual(1);
      expect(name.right).toBeLessThanOrEqual(amounts[index].left);
      expect(metas[index].height).toBeLessThanOrEqual(21);
    }
    expect(Math.max(...amounts.map((box) => box.right)) - Math.min(...amounts.map((box) => box.right))).toBeLessThanOrEqual(1);
    const [switchBox] = await boxesOf(card.getByRole("switch").first());
    expect([Math.round(switchBox.right - switchBox.left), Math.round(switchBox.height)]).toEqual([34, 20]);
    const stats = await boxesOf(card.locator(".project-budget-stats > div"));
    expect(new Set(stats.map((box) => Math.round(box.top))).size).toBe(1);

    await page.screenshot({ path: shotPath(`project-budget-${width}-${theme}.png`), fullPage: true });
    const touchMin = isPhone ? 40 : undefined;
    expect(await auditUi(page, { scope: ".project-budget", touchMin })).toEqual([]);
    expect(await auditUi(page, { scope: ".pw-tabs-frame", touchMin })).toEqual([]);

    if (isPhone) {
      await expect(card.getByRole("button", { name: "Edit Claude Pro x2" })).toBeHidden();
      await card.getByRole("button", { name: "Actions for Claude Pro x2" }).click();
      const menu = page.locator(".ny-tmenu");
      await expect(menu.getByRole("button", { name: "Delete this expense" })).toBeVisible();
      await menu.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((item) => item.finished)));
      await page.screenshot({ path: shotPath(`project-budget-menu-${width}-${theme}.png`) });
      expect(await auditUi(page, { scope: ".ny-tmenu", touchMin })).toEqual([]);
      await menu.getByRole("button", { name: "Edit expense" }).click();
    } else {
      await card.getByRole("button", { name: "Edit Claude Pro x2" }).click();
    }
    await expect(card.getByLabel("Name", { exact: true })).toHaveValue("Claude Pro x2");
    await page.screenshot({ path: shotPath(`project-budget-form-${width}-${theme}.png`), fullPage: true });
    expect(await auditUi(page, { scope: ".project-budget", touchMin })).toEqual([]);
  });
}

test("empty budget shows one add action", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStorage(page, { lang: "en", demo: true });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
  await page.locator(".pw-tabs-organize").click();
  const editor = page.locator(".pw-layout-editor");
  await editor.getByRole("button", { name: "Show Budget" }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  await page.locator(".pw-tabs").getByRole("button", { name: "Budget", exact: true }).click();
  const card = page.locator(".project-budget");
  await expect(card.getByRole("button")).toHaveCount(1);
  expect(await auditUi(page, { scope: ".project-budget", touchMin: 40 })).toEqual([]);
  await card.getByRole("button").click();
  await expect(card.getByLabel("Name", { exact: true })).toBeVisible();
});
