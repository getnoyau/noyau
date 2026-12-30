// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

const PROFILE = { id: "owner", name: "Alex", theme: "noyau", primary: true, hasPassword: true };
const PROJECTS = [
  { id: "atlas", name: "Atlas", profileId: "owner", canEdit: true },
  { id: "helix", name: "Helix", profileId: "owner", canEdit: true },
];

async function mockServer(page, { isSignedIn = true } = {}) {
  let hasSession = isSignedIn;
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const answer = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/auth/profiles") return answer({ setupNeeded: false, picker: false, signup: "closed", profiles: [] });
    if (pathname === "/api/auth" && route.request().method() === "POST") { hasSession = true; return answer({ authenticated: true, profile: PROFILE }); }
    if (!hasSession) return answer({ error: "Sign-in required." }, 401);
    if (pathname === "/api/auth/session") return answer({ authenticated: true, profile: PROFILE });
    if (pathname === "/api/profiles") return answer({ profiles: [PROFILE], activeProfileId: PROFILE.id });
    if (pathname === "/api/sessions") return answer({ sessions: [], quotas: {}, assistants: {} });
    if (pathname === "/api/modules") return answer({ modules: [], proposals: [] });
    if (pathname === "/api/projects") return answer({ projects: PROJECTS });
    if (pathname === "/api/todos") return answer({ todos: [], folders: [] });
    return answer({});
  });
  await seedStorage(page, { lang: "en" });
}

const pageTitle = (page) => page.locator(".pw-head-title strong");
const cards = (page) => page.locator(".pw-card-open");
const projectInAddress = (page) => new URL(page.url()).searchParams.get("project");

for (const width of [1280, 390]) test.describe(`project address at ${width}px`, () => {
  test.beforeEach(({ page }) => page.setViewportSize({ width, height: 850 }));

  test("opens the project at first load, and Back shows the list", async ({ page }) => {
    await mockServer(page);
    await page.goto("/?view=projects&project=helix");
    await expect(pageTitle(page)).toHaveText("Helix");
    expect(projectInAddress(page)).toBe("helix");
    await page.goBack();
    await expect(cards(page)).toHaveCount(2);
    // A reload after Back stays on the list.
    await expect.poll(() => projectInAddress(page)).toBeNull();
    await page.reload();
    await expect(cards(page)).toHaveCount(2);
  });

  test("shows the project list for an unknown project", async ({ page }) => {
    await mockServer(page);
    await page.goto("/?view=projects&project=gone");
    await expect(cards(page)).toHaveCount(2);
    await expect(pageTitle(page)).toHaveCount(0);
  });

  test("opens the project after a sign-in", async ({ page }) => {
    await mockServer(page, { isSignedIn: false });
    await page.goto("/?view=projects&project=atlas");
    await page.locator("#login-identifier").fill("Alex");
    await page.locator("#login-password").fill("a-test-password");
    await page.locator(".nyauth-submit").click();
    await expect(pageTitle(page)).toHaveText("Atlas");
  });

  test("follows the in-app navigation event from one project to another, then to the list", async ({ page }) => {
    await mockServer(page);
    await page.goto("/");
    const navigate = (url) => page.evaluate((target) => window.dispatchEvent(new CustomEvent("noyau:navigate", { detail: { url: target } })), url);
    await expect(page.locator("#main-content")).toBeVisible();
    await navigate("/?view=projects&project=atlas");
    await expect(pageTitle(page)).toHaveText("Atlas");
    await navigate("/?view=projects&project=helix");
    await expect(pageTitle(page)).toHaveText("Helix");
    await navigate("/?view=projects");
    await expect(cards(page)).toHaveCount(2);
  });
});
