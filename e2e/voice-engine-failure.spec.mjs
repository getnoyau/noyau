// SPDX-License-Identifier: AGPL-3.0-only
// A recogniser that cannot start must be heard of on the device that is listening, once. Real server, fake python3.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The server's certificate is its own: without this switch the page is not a secure context and has no microphone.
test.use({ launchOptions: [async ({ browserName }, use) => use(browserName === "chromium" ? { args: ["--ignore-certificate-errors"] } : {}), { scope: "worker" }] });

// Lives long enough to look started, then dies as a library built for another system does, without saying "ready".
const DEAD_RECOGNISER = `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(require("node:path").join(process.env.NOYAU_DATA_DIR, "started"), "x");
setTimeout(() => process.exit(1), 1500);
`;

// A silent stream in place of the device's microphone: permission on a self-signed origin is not what is tested.
const standInMicrophone = () => { if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; };

let noyau;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  await fs.writeFile(path.join(noyau.directory, "bin", "python3"), DEAD_RECOGNISER, { mode: 0o700 });
  await fs.mkdir(path.join(noyau.directory, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
});
test.afterAll(async () => { await noyau?.stop(); });

test("a recogniser that cannot start stops the mic and says so", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: PHONE_VIEWPORT, hasTouch: true, isMobile: true });
  await noyau.login(context);
  await context.addInitScript(standInMicrophone);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const page = await context.newPage();
  await fs.rm(path.join(noyau.directory, "started"), { force: true });
  await page.goto(`${noyau.url}/?view=settings&section=machine`);
  const mic = page.getByRole("switch", { name: "Mic mode" });
  await mic.click();
  const message = page.getByText("Speech recognition could not start on this computer. On it, run scripts/voice-install.sh.");
  const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ has: message });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".voice-overlay")).toBeHidden();
  await expect(mic).not.toBeChecked();
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".ny-dialog" })).toEqual([]);
  await page.screenshot({ path: shotPath("voice-failed-390.png") });
  // Longer than the first reconnection delay: nothing starts a second recogniser.
  await page.waitForTimeout(2500);
  expect(await fs.readFile(path.join(noyau.directory, "started"), "utf8")).toBe("x");
  await context.close();
});

async function micModeWithoutDeviceMicrophone(browser, options) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", ...options });
  await noyau.login(context);
  await context.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("Permission denied")); });
  const page = await context.newPage();
  const hostStarts = [];
  page.on("request", (request) => { if (request.url().endsWith("/api/voice/start")) hostStarts.push(request.url()); });
  await page.goto(`${noyau.url}/?view=settings&section=machine`);
  const mic = page.getByRole("switch", { name: "Mic mode" });
  await mic.click();
  return { context, page, mic, hostStarts };
}

test("a phone whose microphone is refused never turns on the computer's", async ({ browser }) => {
  const { context, page, mic, hostStarts } = await micModeWithoutDeviceMicrophone(browser, { viewport: PHONE_VIEWPORT, hasTouch: true, isMobile: true });
  await expect(page.locator(".ny-dialog")).toContainText("Permission denied", { timeout: 15_000 });
  await expect(mic).not.toBeChecked();
  await expect(page.locator(".voice-overlay")).toBeHidden();
  expect(hostStarts).toEqual([]);
  await context.close();
});

test("a computer with no microphone says so and does not show it listens", async ({ browser }) => {
  const { context, page, mic, hostStarts } = await micModeWithoutDeviceMicrophone(browser, {});
  await expect(page.locator(".ny-dialog")).toContainText("This computer has no microphone.", { timeout: 15_000 });
  await expect(mic).not.toBeChecked();
  await expect(page.locator(".voice-overlay")).toBeHidden();
  expect(hostStarts.length).toBe(1);
  await context.close();
});

test("a phone whose voice socket is refused says why and stops", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: PHONE_VIEWPORT, hasTouch: true, isMobile: true });
  await noyau.login(context);
  await context.addInitScript(standInMicrophone);
  await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  await context.routeWebSocket(/\/ws\/voice/, (socket) => socket.close());
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=settings&section=machine`);
  const mic = page.getByRole("switch", { name: "Mic mode" });
  await mic.click();
  // A browser is not the app: it keeps the plain refusal, and still never the computer's microphone.
  await expect(page.locator(".ny-dialog")).toContainText("Microphone link refused.", { timeout: 15_000 });
  await expect(mic).not.toBeChecked();
  await context.close();
});
