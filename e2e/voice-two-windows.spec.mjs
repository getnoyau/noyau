// SPDX-License-Identifier: AGPL-3.0-only
// Hands-free voice on Noyau's own microphone shows its cards in every window of the person: a confirmed one must still run once.
// Real server and event streams; only the microphone (arecord) and the recogniser are fakes.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";

const FAKE_MICROPHONE = `#!/usr/bin/env node
if (!process.argv.includes("-l")) setInterval(() => process.stdout.write(Buffer.alloc(3200)), 100);
`;
// Says the sentence the test writes in a file, when sound reaches it.
const FAKE_RECOGNISER = `#!/usr/bin/env node
const fs = require("node:fs");
const file = require("node:path").join(process.env.NOYAU_DATA_DIR, "say-final");
process.stdin.on("data", () => {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); fs.rmSync(file); } catch { return; }
  process.stdout.write(JSON.stringify({ type: "final", text }) + "\\n");
});
process.stdin.on("end", () => process.exit(0));
`;

let noyau;
let context;
const windows = [];

async function say(text) {
  const target = path.join(noyau.directory, "say-final");
  await fs.writeFile(`${target}.tmp`, text);
  await fs.rename(`${target}.tmp`, target);
}

async function openWindow(url) {
  const page = await context.newPage();
  const created = [];
  page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/todos") created.push(request.postDataJSON().text); });
  const listening = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
  await page.goto(`${noyau.url}/${url}`);
  await listening;
  return { page, created, card: page.getByTestId("voice-card"), overlay: page.locator(".voice-overlay") };
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  await fs.writeFile(path.join(noyau.directory, "bin", "arecord"), FAKE_MICROPHONE, { mode: 0o700 });
  await fs.writeFile(path.join(noyau.directory, "bin", "python3"), FAKE_RECOGNISER, { mode: 0o700 });
  await fs.mkdir(path.join(noyau.directory, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport: DESKTOP_VIEWPORT });
  await noyau.login(context);
  // No microphone in this browser: Noyau's own one listens.
  await context.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("no microphone")); });
  const first = await openWindow("?view=settings&section=machine");
  await first.page.getByRole("switch", { name: "Mic mode" }).click();
  await expect(first.overlay).toBeVisible({ timeout: 15_000 });
  const second = await openWindow("?view=todos");
  await expect(second.overlay, "the host microphone is shown in every window").toBeVisible();
  windows.push(first, second);
});
test.afterAll(async () => { await context?.close(); await noyau?.stop(); });

for (const [label, task, confirm] of [
  ["tapped in the second window", "appeler Paul", () => windows[1].card.getByRole("button", { name: "Confirm", exact: true }).click()],
  ["said aloud", "appeler Marie", () => say("oui")],
]) {
  test(`a proposal shown in two windows and confirmed once creates one task, ${label}`, async () => {
    await say(`crée une nouvelle tâche ${task}`);
    for (const { card } of windows) await expect(card).toContainText(task);
    await confirm();
    for (const { card } of windows) await expect(card).toBeHidden();
    // A window runs the proposal in the same step as it closes the card: once both are closed, every request has left.
    const tasks = () => windows[0].page.evaluate(async () => (await (await fetch("/api/todos")).json()).todos.map((todo) => todo.text));
    await expect.poll(tasks).toContain(task);
    await windows[1].page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => setTimeout(resolve, 0)); }));
    expect(windows.map(({ created }) => created.filter((text) => text === task).length).reduce((sum, count) => sum + count, 0), "requests sent by the two windows").toBe(1);
    expect((await tasks()).filter((text) => text === task), "tasks in the list").toHaveLength(1);
  });
}
