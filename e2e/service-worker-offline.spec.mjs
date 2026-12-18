// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { chromiumArgs, stubWebKitPush } from "./helpers/engines.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

test.use({ launchOptions: chromiumArgs(["--ignore-certificate-errors"]) });

let server;
test.beforeAll(async () => {
  server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n", ports: [5391, 5392] });
});
test.afterAll(async () => { await server?.stop(); });

test("public app shell opens offline without caching account responses", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "allow" });
  await stubWebKitPush(context);
  try {
    const page = await context.newPage();
    await page.goto(server.url);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      if (registration.active?.state !== "activated") await new Promise((resolve) => registration.active?.addEventListener("statechange", resolve));
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cached = await page.evaluate(async () => {
      const keys = await caches.keys();
      const entries = await Promise.all(keys.map(async (key) => (await (await caches.open(key)).keys()).map((request) => new URL(request.url).pathname)));
      return entries.flat();
    });
    expect(cached).toContain("/__noyau-shell");
    expect(cached.some((url) => url.startsWith("/api/"))).toBe(false);
    await context.setOffline(true);
    await page.goto(server.url);
    await expect(page.locator("#root")).toBeAttached();
    expect(await page.evaluate(() => performance.getEntriesByType("resource").some((entry) => entry.name.includes("/assets/") && entry.initiatorType === "script"))).toBe(true);
  } finally { await context.close(); }
});
