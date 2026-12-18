// SPDX-License-Identifier: AGPL-3.0-only
// Per-engine differences of the test browsers (not of real Safari or Firefox).

/** `test.use({ launchOptions: chromiumArgs([...]) })`: command-line switches that only Chromium understands. */
export const chromiumArgs = (args) => [async ({ browserName }, use) => use(browserName === "chromium" ? { args } : {}), { scope: "worker" }];

// Playwright's Linux WebKit has no push service: PushManager.getSubscription() freezes the page for good.
// Real Safari answers it; the config blocks service workers in WebKit, and specs that need one call this.
export async function stubWebKitPush(context) {
  if (context.browser()?.browserType().name() !== "webkit") return;
  await context.addInitScript(() => { if (window.PushManager) PushManager.prototype.getSubscription = () => Promise.resolve(null); });
}

/** Service workers on by default, except in WebKit (see stubWebKitPush). */
export const DEFAULT_SERVICE_WORKERS = async ({ browserName }, use) => use(browserName === "webkit" ? "block" : "allow");
