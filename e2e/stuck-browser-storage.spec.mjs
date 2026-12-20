// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { test, expect } from "@playwright/test";
import { chromiumArgs, stubWebKitPush } from "./helpers/engines.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ launchOptions: chromiumArgs(["--ignore-certificate-errors"]) });

let server;
test.beforeAll(async ({ browser }) => {
  server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await server.login(context);
  const { preview } = await server.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: path.resolve("examples/plugins/hello") });
  await server.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: [] });
  await server.api(context, "PATCH", "/api/plugins/hello", { enabled: true, availability: "admins" });
  await context.close();
});
test.afterAll(async () => { await server?.stop(); });

// After an unclean shutdown the browser's Cache Storage can stop answering: the app must not wait on it forever.
test("a plugin page opens even when the browser storage never answers", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "allow", viewport: { width: 1280, height: 860 } });
  await stubWebKitPush(context);
  try {
    await server.login(context);
    const page = await context.newPage();
    await page.goto(server.url);
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      if (registration.active?.state !== "activated") await new Promise((resolve) => registration.active?.addEventListener("statechange", resolve));
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    // From now on every Cache Storage call in the page hangs, as after the founder's reboot.
    await page.addInitScript(() => { const never = () => new Promise(() => {}); CacheStorage.prototype.open = never; CacheStorage.prototype.keys = never; CacheStorage.prototype.match = never; });
    await page.goto(`${server.url}/?view=plugin%3Ahello%2Fcard`);
    const plugin = page.locator('[data-plugin-view="plugin:hello/card"]');
    await expect(plugin.frameLocator("iframe").getByRole("button", { name: /Léa/ })).toBeVisible({ timeout: 15_000 });
    await expect(plugin.locator(".ny-loading")).toHaveCount(0);
    expect(await auditUi(page, { scope: ".nyplug-page" })).toEqual([]);
  } finally { await context.close(); }
});
