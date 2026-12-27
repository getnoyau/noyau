// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { mockApi } from "./helpers/api-mock.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Answers without the expected data (a proxy's page, a dev server's fallback) must not take the whole interface down.
const DEMO_URL = "/?demo=heavy&view=todos";
const BAD_ANSWERS = { "an HTML page": ["<!doctype html>", "text/html"], "an empty object": ["{}", "application/json"] };
test.use({ serviceWorkers: "block" });

// The demo replaces window.fetch: this stays in front of it and answers one path itself.
async function answerWith(page, path, [body, type]) {
  await page.addInitScript(({ path, body, type }) => {
    const network = window.fetch.bind(window);
    let demo = network;
    const front = (...args) => {
      const { pathname } = new URL(typeof args[0] === "string" ? args[0] : args[0].url, location.href);
      if (!pathname.startsWith("/api/")) return network(...args);
      if (pathname !== path) return demo(...args);
      window.badAnswers = (window.badAnswers || 0) + 1;
      return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": type } }));
    };
    Object.defineProperty(window, "fetch", { get: () => front, set: (next) => { demo = next === front ? network : next; } });
  }, { path, body, type });
}

for (const path of ["/api/profiles", "/api/projects"]) for (const [name, answer] of Object.entries(BAD_ANSWERS)) {
  test(`the tasks still open when ${path} answers ${name}`, async ({ page }) => {
    await answerWith(page, path, answer);
    await page.goto(DEMO_URL);
    await expect(page.locator(".todo-folder-card").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.badAnswers)).toBeGreaterThan(0);
    await expect(page.locator(".ny-boundary-actions")).toHaveCount(0);
  });
}

// Everything answers with a page: Vite's here, a captive portal's in a hotel. Then the real server is back.
const PORTAL = { contentType: "text/html", body: "<!doctype html><title>Sign in</title>" };
const session = { id: "a1", name: "Atlas", assistant: "claude", status: "running", agentStatus: { state: "working", label: "Travail" } };

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`the demo's code cannot be loaded and no server answers at ${viewport.width}px: said so, with a retry, then back alone`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.route("**/demo/demo-mode.js*", (route) => route.abort());
    await page.goto("/?demo=heavy");
    const screen = page.locator(".ny-offline-connect");
    await expect(screen.getByRole("heading", { name: "Serveur injoignable" })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".boot, .ny-boundary-actions")).toHaveCount(0);
    await waitForAnimations(page);
    await page.screenshot({ path: info.outputPath(`portal-first-visit-${viewport.width}.png`) });
    expect(await auditUi(page, { scope: ".ny-offline-connect" })).toEqual([]);
    await screen.getByRole("button", { name: "Réessayer maintenant" }).click();
    await expect(screen).toBeVisible({ timeout: 15_000 });
    await mockApi(page, { sessions: [session] });
    // Nothing is clicked: the next attempt finds the server.
    await expect(screen).toBeHidden({ timeout: 20_000 });
    await expect(page.getByText("Atlas").filter({ visible: true }).first()).toBeVisible();
    await expect(page.locator(".ny-boundary-actions")).toHaveCount(0);
  });

  test(`someone signed in behind a captive portal at ${viewport.width}px keeps their screen, is told, and is back alone`, async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    let isPortal = false;
    await mockApi(page, { sessions: [session] });
    await page.route(/\/(api\/|version\.json)/, (route) => (isPortal ? route.fulfill(PORTAL) : route.fallback()));
    await page.goto("/");
    await expect(page.getByText("Atlas").filter({ visible: true }).first()).toBeVisible();
    isPortal = true;
    await page.reload();
    await expect(page.getByText("Atlas").filter({ visible: true }).first()).toBeVisible();
    const banner = page.locator(".nysl");
    await expect(banner).toBeVisible({ timeout: 25_000 });
    // A real click: visible is not enough when the message box of the phone's Home covers the banner.
    await banner.getByRole("button", { name: "Reconnecter" }).click({ trial: true });
    await expect(banner).toBeVisible();
    await expect(page.locator(".ny-boundary-actions")).toHaveCount(0);
    await waitForAnimations(page);
    await page.screenshot({ path: info.outputPath(`portal-signed-in-${viewport.width}.png`) });
    expect(await auditUi(page, { scope: ".nysl" })).toEqual([]);
    isPortal = false;
    await expect(banner).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText("Atlas").filter({ visible: true }).first()).toBeVisible();
  });
}
