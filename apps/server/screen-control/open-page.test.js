// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { openInDefaultBrowser } from "./open-page.js";

const harness = (defaultBrowser) => {
  const seen = [];
  return {
    seen,
    options: {
      platformName: "linux", env: {}, ask: async () => defaultBrowser,
      openChromeProfile: async (url) => { seen.push(["profile", url]); },
      open: async (url, { spawnImpl }) => { spawnImpl?.("xdg-open", [url], {}); return true; },
      spawnImpl: (command, args, options) => { seen.push([command, args[0], options.env.ACCESSIBILITY_ENABLED]); },
    },
  };
};

test("Linux: a default browser other than Google Chrome opens the page itself, readable on the screen", async () => {
  for (const browser of ["firefox.desktop", "chromium.desktop", "google-chrome-beta.desktop", "com.google.Chrome.beta.desktop", "firefox_firefox.desktop", ""]) {
    const { seen, options } = harness(browser);
    assert.equal(await openInDefaultBrowser("https://example.com/", options), true);
    assert.deepEqual(seen, [["xdg-open", "https://example.com/", "1"]], browser);
  }
});

test("Linux: Google Chrome as the default browser keeps the agent account's profile", async () => {
  for (const name of ["google-chrome.desktop", "com.google.Chrome.desktop"]) {
    const { seen, options } = harness(name);
    await openInDefaultBrowser("https://example.com/", options);
    assert.deepEqual(seen, [["profile", "https://example.com/"]], name);
  }
});

test("elsewhere the system's own default browser is used", async () => {
  const { seen, options } = harness("google-chrome.desktop");
  await openInDefaultBrowser("https://example.com/", { ...options, platformName: "win32", open: async (url) => { seen.push(["system", url]); return true; } });
  assert.deepEqual(seen, [["system", "https://example.com/"]]);
});
