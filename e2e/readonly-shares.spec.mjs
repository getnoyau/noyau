// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
const profile = { id: "alex", name: "Alex", theme: "noyau", primary: false, hasPassword: true };
const common = (pathname) => {
  if (pathname === "/api/auth/session") return { authenticated: true, profile };
  if (pathname === "/api/profiles") return { profiles: [profile], activeProfileId: profile.id };
  if (pathname === "/api/sessions") return { sessions: [], quotas: {}, assistants: {} };
  if (pathname === "/api/modules") return { modules: [], proposals: [] };
  if (pathname === "/api/system/power") return { sleeping: false };
  return null;
};

// List received read-only: no checkbox, swipe, edit, menu or delete.
for (const width of [1280]) test(`read-only Todo list at ${width}px`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 800 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page);
  const folders = [{ id: "kim/voyage", name: "Voyage", ownerProfileId: "kim", ownerName: "Kim", access: "read" }];
  const todos = [{ id: "todo-1", text: "Réserver le train", folderId: "kim/voyage", status: "todo", priority: "high", createdAt: "2026-11-20T10:00:00.000Z" }];
  const writes = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(`${req.method()} ${pathname}`);
    const body = common(pathname) || (pathname === "/api/projects" ? { projects: [] } : pathname === "/api/todos" ? { todos, folders } : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=todos");
    await page.getByRole("button", { name: /Voyage/ }).first().click();
    await expect(page.locator(".todo-readonly-badge")).toHaveText("Lecture seule");
    const card = page.locator('[data-todo-id="todo-1"]');
    await expect(card).toBeVisible();
    await expect(card).toHaveClass(/is-readonly/);
    await expect(card.locator(".task-card-priority")).toBeDisabled();
    await expect(card.locator(".task-card-actions, .todo-drag")).toHaveCount(0);
    await expect(card.locator("details")).toHaveCount(0);
    await card.locator(".task-card-priority.prio-high").click({ force: true });
    await expect(page.getByRole("button", { name: /Renommer Voyage|Supprimer Voyage/ })).toHaveCount(0);
    await expect(page.locator("form.todo-add")).toHaveCount(0);
    expect(writes.filter((entry) => entry.includes("/api/todos"))).toEqual([]);
  } finally { await context.close(); }
});

// Project received read-only: no "Nouvel agent", no budget addition, no discussion composer (the server answers 403).
for (const [width, theme] of [[1280, "noyau"]]) test(`read-only shared project at ${width}px, ${theme} theme`, async ({ browser }) => {
  const { auditUi } = await import("./ui-audit.mjs");
  const context = await browser.newContext({ viewport: { width, height: 820 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page);
  const me = { ...profile, theme };
  const project = { id: "project-orbit-abc123", name: "Orbit", profileId: "kim", canEdit: false, access: "read", shared: true, owner: { id: "kim", name: "Kim" }, rootPath: null,
    budget: { items: [{ id: "b1", name: "Hébergement", amount: 12, cadence: "monthly", kind: "subscription", category: "SaaS / API", billingDay: 5, active: true }] } };
  const writes = [];
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(`${req.method()} ${pathname}`);
    const body = pathname === "/api/auth/session" ? { authenticated: true, profile: me } : pathname === "/api/profiles" ? { profiles: [me], activeProfileId: me.id }
      : common(pathname) || (pathname === "/api/projects" ? { projects: [project] } : pathname.endsWith("/chat") ? { messages: [], pending: false } : {});
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=projects");
    if (width === 390) await page.locator(".project-card").filter({ hasText: "Orbit" }).locator('button:not([aria-label^="Déplacer"])').first().click();
    else await page.locator("main").getByText("Orbit", { exact: true }).first().click();
    const tab = (name) => width === 390 ? page.getByRole("navigation", { name: "Sections de Orbit" }).getByRole("button", { name }) : page.locator("main button").filter({ hasText: new RegExp(`^${name}`) }).first();
    if (width === 1280) {
      await expect(page.locator(".pw-head-tool").first()).toBeVisible();
      await expect(page.locator(".pw-overview-actions, .pw-share")).toHaveCount(0);
    }
    await tab("Budget").click();
    await expect(page.locator(".project-budget-item", { hasText: "Hébergement" })).toBeVisible();
    await expect(page.locator(".project-budget-add, .project-budget-item-actions")).toHaveCount(0);
    await expect(page.locator(".project-budget-item").getByRole("switch").first()).toBeDisabled();
    expect(await auditUi(page, { scope: ".project-budget-item" })).toEqual([]);
    await tab("Discussion").click();
    await expect(page.locator(".project-chat-readonly")).toBeVisible();
    await expect(page.locator(".project-chat-compose")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".project-chat" })).toEqual([]);
    await page.screenshot({ path: shotPath(`recette-projet-lecture-${width}-${theme}.png`) });
    expect(writes.filter((entry) => entry.includes("/api/projects") || entry.includes("/api/sessions"))).toEqual([]);
  } finally { await context.close(); }
});

