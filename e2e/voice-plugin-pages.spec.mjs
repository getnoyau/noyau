// SPDX-License-Identifier: AGPL-3.0-only
// Voice navigation to a plugin page, a project said with a misheard verb, and "Not what I meant" marking the sentence in the local log.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

let noyau;
let source;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  source = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-voice-plugin-"));
  await fs.mkdir(path.join(source, "ui"));
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({
    manifestVersion: 1, id: "social", name: "Social", version: "1.0.0", description: "A page.", author: { name: "Test" }, license: "MIT", noyau: ">=0.229.0",
    availability: "members", permissions: [],
    contributes: { views: [{ id: "main", title: "Social", icon: "app", nav: "more", kind: "frame", entry: "ui/index.html" }] },
  }));
  await fs.writeFile(path.join(source, "ui", "index.html"), "<!doctype html><html><body><h1>Social page</h1></body></html>");
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: source });
  await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: [] });
  await noyau.api(context, "PATCH", "/api/plugins/social", { enabled: true });
  await noyau.api(context, "POST", "/api/projects", { name: "Quivote" });
  await noyau.createSession(context, "Plugin Social");
  await context.close();
});
test.afterAll(async () => {
  await noyau?.stop();
  if (source) await fs.rm(source, { recursive: true, force: true });
});

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`the plugin page, not the agent of the same name, and a project after a misheard verb, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const page = await context.newPage();
    // The page must be listening to the voice events before a sentence is said: one sent earlier is lost, not queued.
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=todos`);
    await expect(page.getByRole("heading", { name: "Tasks" }).first()).toBeVisible({ timeout: 20_000 });
    await voiceEvents;
    const say = (text) => page.evaluate(async (spoken) => { await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) }); }, text);

    await say("va sur le plugin social");
    await expect(page.frameLocator("iframe.nyplug-frame").getByRole("heading", { name: "Social page" })).toBeVisible({ timeout: 15_000 });

    // "va" heard as "ça va": the project still opens.
    await say("ça va sur Quivote");
    if (label === "desktop") await expect(page.getByRole("heading", { name: "Quivote" }).first()).toBeVisible();
    await expect(page.locator("iframe.nyplug-frame:visible")).toHaveCount(0);
    await expect(page.locator(".view-skeleton")).toHaveCount(0, { timeout: 15_000 });

    // "Not what I meant" on a card marks the sentence in the local log and drops the card.
    await say("crée une tâche pour demain acheter du pain");
    const card = page.getByTestId("voice-card");
    await expect(card).toContainText("acheter du pain");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-not-what-i-meant-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-card" })).toEqual([]);
    await card.getByRole("button", { name: "Not what I meant" }).click();
    await expect(card).toBeHidden();
    const file = path.join(noyau.directory, "voice", "utterances.jsonl");
    await expect.poll(async () => (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.marked && entry.heard.includes("acheter du pain")).length).toBeGreaterThan(0);
    expect((await fs.stat(file)).mode & 0o077).toBe(0);

    // The owner sees the log setting, clears it and turns it off; nothing is kept afterwards.
    const entries = async () => (await fs.readFile(file, "utf8").catch(() => "")).split("\n").filter(Boolean).length;
    await page.goto(`${noyau.url}/?view=settings&section=machine`);
    const row = page.locator("article", { hasText: "Keep a log of voice commands" });
    await expect(row).toContainText("kept");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-log-setting-${label}.png`) });
    expect(await auditUi(page, { scope: "article[data-setting='voice-log']" })).toEqual([]);
    await row.getByRole("button", { name: "Clear log" }).click();
    await expect.poll(entries).toBe(0);
    await row.getByRole("switch", { name: "Keep a log of voice commands" }).click();
    await expect(row.getByRole("switch", { name: "Keep a log of voice commands" })).toHaveAttribute("aria-checked", "false");
    await page.evaluate(async () => { await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "va sur l'accueil" }) }); });
    await page.waitForTimeout(500);
    expect(await entries()).toBe(0);
    // The server is shared by both viewports: leave the log on, as it is by default.
    await page.evaluate(async () => { await fetch("/api/voice/log", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: true }) }); });
    await context.close();
  });
}
