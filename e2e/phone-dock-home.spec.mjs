// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// iPhone 390 (WebKit): the open agent goes away while its thread is on screen, or the app reopens
// on an agent that no longer exists. Home takes its place, and the bottom bar must come with it.
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];
test.use({ ...iphone, browserName: "webkit", serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 } });

const shots = process.env.MOBILE_CAPTURE;
const profile = { id: "alex", name: "Alex", theme: "noyau", primary: true, hasPassword: true };
const agent = (id, name, state) => ({ id, name, assistant: "claude", status: "running", state, projectId: "p1", cwd: "/project", createdAt: "2026-12-20T10:00:00.000Z", lastActivityAt: "2026-12-20T10:00:00.000Z", canEdit: true });
const kept = agent("a-kept", "Relecture du devis", "working");
const gone = agent("a-gone", "Agent fermé ailleurs", "available");

async function mockServer(page, sessions) {
  const server = { sessions };
  await seedStorage(page);
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const body = {
      "/api/auth/session": { authenticated: true, profile },
      "/api/profiles": { profiles: [profile], activeProfileId: profile.id },
      "/api/sessions": { sessions: server.sessions, quotas: {}, assistants: {} },
      "/api/projects": { projects: [{ id: "p1", name: "Atlas", rootPath: "/project" }] },
      "/api/modules": { modules: [], proposals: [] },
      "/api/system/power": { sleeping: false },
    }[pathname] || {};
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return server;
}

async function expectHomeWithBar(page, shotName) {
  const dock = page.locator(".ny-dock");
  await expect(page.locator(".mobile-dashboard .ny-home-composer")).toBeVisible();
  if (shots) { await page.waitForTimeout(600); await page.screenshot({ path: shotPath(`${shotName}.png`, shots) }); } // bar slide finished
  await expect(dock).not.toHaveClass(/in-thread/);
  await expect(dock).toHaveCSS("opacity", "1");
  await expect(dock.locator('[data-tab="home"]')).toHaveAttribute("aria-current", "page");
  await expect.poll(() => dock.evaluate((el) => el.getBoundingClientRect().bottom), "bar on screen").toBeLessThanOrEqual(844);
  expect(await auditUi(page, { scope: ".mobile-dashboard" })).toEqual([]);
  expect(await auditUi(page, { scope: ".ny-dock" })).toEqual([]);
  // A finger reaches it: the Agents list opens, with the bar still there.
  await dock.locator('[data-tab="threads"]').tap();
  await expect(page.locator(".ny-m-screen")).toBeVisible();
  await expect(dock).toHaveCSS("opacity", "1");
}

test("the open agent is removed elsewhere: home comes back with its bottom bar", async ({ page }) => {
  const server = await mockServer(page, [kept, gone]);
  await page.goto("/?session=a-gone");
  await expect(page.locator(".ny-dock")).toHaveClass(/in-thread/);
  await expect(page.locator(".mobile-dashboard")).toHaveCount(0);
  server.sessions = [kept];
  await page.evaluate(() => window.dispatchEvent(new Event("noyau:engines-changed")));
  await expectHomeWithBar(page, "dock-removed");
});

test("the app opens on an agent that no longer exists: home shows its bottom bar", async ({ page }) => {
  await mockServer(page, [kept]);
  await page.goto("/?session=a-gone");
  await expectHomeWithBar(page, "dock-missing-session");
});
