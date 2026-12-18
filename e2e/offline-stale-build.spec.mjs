// SPDX-License-Identifier: AGPL-3.0-only
// Offline launch on an older cached build, then back online: the page must end on the build the server serves now.
// Two builds on the same server: dist/index.html is swapped between a "stale" copy (other entry file) and the real one.
import { test, expect } from "@playwright/test";
import { chromiumArgs, stubWebKitPush } from "./helpers/engines.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

test.use({ launchOptions: chromiumArgs(["--ignore-certificate-errors"]) });
test.describe.configure({ mode: "serial", timeout: 120_000 });

const dist = path.resolve("dist");
const STALE_ENTRY = "/assets/index-STALEBLD1.js";
const saved = {};
let currentHtml, staleHtml, currentEntry, server;

async function setBuild(kind) {
  await fs.writeFile(path.join(dist, "index.html"), kind === "stale" ? staleHtml : currentHtml);
}

test.beforeAll(async () => {
  currentHtml = await fs.readFile(path.join(dist, "index.html"), "utf8");
  currentEntry = currentHtml.match(/<script type="module"[^>]*src="(\/assets\/index-[^"]+\.js)"/)[1];
  // Same code under another hashed name: only the entry tells the two builds apart, like two real deployments.
  await fs.copyFile(path.join(dist, currentEntry), path.join(dist, STALE_ENTRY));
  staleHtml = currentHtml.replace(currentEntry, STALE_ENTRY);
  // Precompressed copies would keep serving the real index.html whatever the test writes.
  for (const suffix of [".br", ".gz"]) saved[suffix] = await fs.readFile(path.join(dist, `index.html${suffix}`)).catch(() => null);
  for (const suffix of [".br", ".gz"]) await fs.rm(path.join(dist, `index.html${suffix}`), { force: true });
  await setBuild("stale");
  server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n", ports: [5310, 5311] });
});

test.afterAll(async () => {
  await server?.stop();
  await fs.writeFile(path.join(dist, "index.html"), currentHtml);
  for (const [suffix, content] of Object.entries(saved)) if (content) await fs.writeFile(path.join(dist, `index.html${suffix}`), content);
  await fs.rm(path.join(dist, STALE_ENTRY), { force: true });
});

const runningEntry = (page) => page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") || null).catch(() => null);
const servedEntry = (page) => page.evaluate(async () => (await (await fetch("/version.json", { cache: "no-store" })).json()).entry);

// First visit on the stale build: the service worker keeps it as the offline shell.
async function installStaleShell(context) {
  await setBuild("stale");
  const page = await context.newPage();
  await page.goto(server.url);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    if (registration.active?.state !== "activated") await new Promise((resolve) => registration.active?.addEventListener("statechange", resolve));
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    for (const key of await caches.keys()) {
      const shell = await (await caches.open(key)).match("/__noyau-shell");
      if (shell) return (await shell.text()).includes("index-STALEBLD1");
    }
    return false;
  })).toBe(true);
  expect(await runningEntry(page)).toBe(STALE_ENTRY);
  // Offline: the server moves to the current build meanwhile; the launch gets the cached stale shell.
  await context.setOffline(true);
  await setBuild("current");
  await page.reload();
  await expect(page.locator("#root")).toBeAttached();
  expect(await runningEntry(page)).toBe(STALE_ENTRY);
  return page;
}

test("offline launch on a stale cached build lands on the current build once back online", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "allow" });
  await stubWebKitPush(context);
  try {
    const page = await installStaleShell(context);
    await context.setOffline(false);
    await expect.poll(() => runningEntry(page), { timeout: 40_000, intervals: [1000] }).toBe(currentEntry);
    expect(await servedEntry(page)).toBe(currentEntry);
    // The offline shell was refreshed too: the next offline launch opens the current build.
    await expect.poll(() => page.evaluate(async () => {
      for (const key of await caches.keys()) {
        const shell = await (await caches.open(key)).match("/__noyau-shell");
        if (shell && !(await shell.text()).includes("index-STALEBLD1")) return true;
      }
      return false;
    })).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#root")).toBeAttached();
    expect(await runningEntry(page)).toBe(currentEntry);
  } finally { await context.close(); }
});

test("text being typed holds the reload until it is cleared", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "allow" });
  await stubWebKitPush(context);
  try {
    const page = await installStaleShell(context);
    await page.evaluate(() => {
      const draft = document.createElement("textarea");
      draft.id = "e2e-draft";
      draft.value = "liste en cours";
      document.body.append(draft);
    });
    await context.setOffline(false);
    // Two version checks (every 10 s) with the server reachable: still the same page, the draft is intact.
    // Cover two scheduled version checks while online.
    const VERSION_CHECK_WINDOW_MS = 22_000;
    await page.waitForTimeout(VERSION_CHECK_WINDOW_MS);
    expect(await runningEntry(page)).toBe(STALE_ENTRY);
    await expect(page.locator("#e2e-draft")).toHaveValue("liste en cours");
    await page.locator("#e2e-draft").evaluate((node) => node.remove());
    await expect.poll(() => runningEntry(page), { timeout: 30_000, intervals: [1000] }).toBe(currentEntry);
  } finally { await context.close(); }
});
