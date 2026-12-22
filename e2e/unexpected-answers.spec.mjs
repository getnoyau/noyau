// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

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

test("the interface stays up when the demo's code cannot be loaded", async ({ page }) => {
  await page.route("**/demo/demo-mode.js*", (route) => route.abort());
  const profiles = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/profiles");
  await page.goto(DEMO_URL);
  await profiles;
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".ny-boundary-actions")).toHaveCount(0);
});
