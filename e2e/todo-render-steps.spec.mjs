// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Long task lists render 60 cards at a time; a linked task past that step is still rendered.
const COUNT = 150;
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, url, viewport, theme) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  await context.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", value); }, theme);
  const page = await context.newPage();
  await page.goto(`${noyau.url}${url}`);
  return { context, page };
}

test("seed", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const tasks = Array.from({ length: COUNT }, (_, i) => `- [ ] Step task ${i + 1}`).join("\n");
  await noyau.api(context, "PUT", "/api/todos/raw", { raw: `## Inbox\n${tasks}\n` });
  await context.close();
});

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`tâches par paliers, ${label}, ${theme}`, async ({ browser }) => {
      const { context, page } = await open(browser, "/?view=todos", viewport, theme);
      await page.getByText("Toutes les tâches").first().click({ timeout: 30_000 });
      const cards = page.locator("[data-todo-id]").filter({ hasText: "Step task" });
      await expect(page.getByText("Step task 60", { exact: true }).first()).toBeAttached({ timeout: 30_000 });
      await expect(page.getByText("Step task 61", { exact: true })).toHaveCount(0);
      const more = page.locator(".todo-show-more").first();
      await expect(more).toHaveText("Afficher 60 de plus");
      await more.scrollIntoViewIfNeeded();
      expect(await auditUi(page, { scope: ".todo-show-more" })).toEqual([]);
      await more.click();
      await expect(page.getByText("Step task 120", { exact: true }).first()).toBeAttached();
      await expect(page.locator(".todo-show-more").first()).toHaveText("Afficher 30 de plus");
      await page.locator(".todo-show-more").first().click();
      await expect(page.getByText(`Step task ${COUNT}`, { exact: true }).first()).toBeAttached();
      await expect(page.locator(".todo-show-more")).toHaveCount(0);
      expect(await cards.count()).toBeGreaterThanOrEqual(COUNT);
      await context.close();
    });
  }
}

test("une tâche ouverte depuis une notification au-delà du premier palier est affichée", async ({ browser }) => {
  const { context, page } = await open(browser, "/?view=todos", { width: 1280, height: 800 }, "noyau");
  const data = await noyau.api(context, "GET", "/api/todos");
  const target = (Array.isArray(data) ? data : data.todos).find((todo) => todo.text === "Step task 140");
  await page.getByText("Toutes les tâches").first().click({ timeout: 30_000 });
  await expect(page.locator(".todo-show-more").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-todo-id="${target.id}"]`)).toHaveCount(0);
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("noyau:navigate-todo", { detail: { id } })), target.id);
  await expect(page.locator(`[data-todo-id="${target.id}"]`).first()).toBeAttached();
  await context.close();
});
