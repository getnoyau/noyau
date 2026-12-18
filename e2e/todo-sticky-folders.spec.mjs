// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const width of [390, 1280]) test(`sticky folder bar and drop after scrolling at ${width}px`, async ({ browser, browserName }) => {
  test.skip(width === 390 && browserName !== "chromium", CDP_ONLY);
  const context = await browser.newContext({ viewport: { width, height: 760 }, locale: "fr-FR", isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  const page = await context.newPage();
  await seedStorage(page);
  const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const folders = [{ id: "folder-root", name: "Projet test", projectId: "project-test" }, { id: "folder-target", name: "Développement", parentId: "folder-root", projectId: "project-test" }];
  let todos = Array.from({ length: 50 }, (_, i) => ({ id: `todo-${String(i).padStart(4, "0")}`, text: `Tâche fictive ${i}`, folderId: "folder-root", projectId: "project-test", status: "todo", createdAt: new Date(1700000000000 + i * 1000).toISOString() }));
  let moved = null;
  await page.route("**/api/**", async (route) => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    let body = {};
    if (pathname === "/api/auth/session") body = { authenticated: true, profile };
    else if (pathname === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (pathname === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (pathname === "/api/modules") body = { modules: [], proposals: [] };
    else if (pathname === "/api/projects") body = { projects: [{ id: "project-test", name: "Projet test" }] };
    else if (pathname === "/api/todos") body = { todos, folders };
    else if (/^\/api\/todos\/todo-\d+$/.test(pathname) && req.method() === "PATCH") {
      const id = pathname.split("/").pop(), patch = req.postDataJSON();
      moved = { id, ...patch }; todos = todos.map((item) => item.id === id ? { ...item, ...patch } : item);
      body = { todos, folders };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  try {
    await page.goto("/?view=todos");
    await page.getByRole("button", { name: "Projet test", exact: true }).first().click();
    const bar = page.getByRole("group", { name: "Sous-dossiers" });
    await expect(bar).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1200));
    await expect.poll(async () => (await bar.boundingBox()).y).toBeLessThan(110);
    const headerBottom = await page.locator(".topbar").evaluate((el) => el.getBoundingClientRect().bottom);
    let box = await bar.boundingBox(); expect(box.y).toBeGreaterThanOrEqual(headerBottom - 1);
    const firstY = box.y;
    await page.evaluate(() => window.scrollBy(0, 500));
    await expect.poll(async () => Math.abs((await bar.boundingBox()).y - firstY)).toBeLessThan(2);
    const target = page.locator('[data-drop-folder="folder-target"]');
    await target.scrollIntoViewIfNeeded();
    const source = page.locator('[data-todo-id="todo-0025"]');
    await source.scrollIntoViewIfNeeded();
    box = await target.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(headerBottom - 1);
    if (width === 390) {
      // No drag handle on a phone: hold the card still, then carry it.
      const from = await source.locator(".todo-card-text").boundingBox(), to = await target.boundingBox();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x + 40, y: from.y + 8 }] });
      await expect(source).toHaveClass(/dragging/);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: to.x + to.width / 2, y: to.y + to.height / 2 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else await source.dragTo(target);
    await expect.poll(() => moved?.folderId, { timeout: 10_000 }).toBe("folder-target");
    expect(moved.id).toBe("todo-0025");
  } finally { await context.close(); }
});
