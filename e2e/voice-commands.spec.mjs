// SPDX-License-Identifier: AGPL-3.0-only
// Voice control end to end: real server and microphone link, a fake recogniser says what the test writes.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const FAKE_RECOGNISER = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(process.env.NOYAU_DATA_DIR, "say");
fs.writeFileSync(path.join(process.env.NOYAU_DATA_DIR, "model-used"), path.basename(process.env.NOYAU_VOICE_MODEL));
process.stdin.on("data", () => {
  try { const text = fs.readFileSync(file, "utf8"); fs.rmSync(file); process.stdout.write(JSON.stringify({ type: "final", text }) + "\\n"); } catch { /* nothing to say */ }
});
process.stdin.on("end", () => process.exit(0));
`;

let noyau;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  await fs.writeFile(path.join(noyau.directory, "bin", "python3"), FAKE_RECOGNISER, { mode: 0o700 });
  // The English model is there too: commands are French and must not be heard with it.
  await Promise.all(["vosk-model-small-fr-0.22", "vosk-model-small-en-us-0.15"].map((name) => fs.mkdir(path.join(noyau.directory, "voice", name), { recursive: true })));
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  await noyau.createSession(context, "Kinvote");
  await noyau.createSession(context, "Nimbus");
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

async function say(text) {
  const target = path.join(noyau.directory, "say");
  await fs.writeFile(`${target}.tmp`, text);
  await fs.rename(`${target}.tmp`, target);
}

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`a command opens the agent despite a badly heard name, and a failed one is shown, ${label}`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => {
      localStorage.setItem("noyau:lang", "en");
      // Chromium refuses even its fake microphone behind a self-signed certificate: a tone stands in for the voice.
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new AudioContext();
        const tone = audio.createOscillator();
        const output = audio.createMediaStreamDestination();
        tone.connect(output);
        tone.start();
        window.testMic = output.stream;
        return output.stream;
      };
    });
    const page = await context.newPage();
    await page.goto(`${noyau.url}/?view=settings&section=machine`);
    const overlay = page.locator(".voice-overlay");
    await page.getByRole("switch", { name: "Mic mode" }).click({ timeout: 20_000 });
    await expect(overlay).toContainText("Voice control");
    await expect(overlay.locator(".voice-overlay-examples li")).toHaveCount(5);
    await expect.poll(() => fs.readFile(path.join(noyau.directory, "model-used"), "utf8").catch(() => "")).toBe("vosk-model-small-fr-0.22");

    await say("switch à la conversation avec l'agent quelque chose");
    await expect(overlay).toContainText("Not understood: \"switch à la conversation avec l'agent quelque chose\"");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-commands-${label}.png`) });
    expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);

    await say("sur l'onglet noyau va sur la vue de l'agent keen vote");
    await expect(page.locator('.agent-conversation[aria-label*="Kinvote"], .agent-conversation [aria-label*="Kinvote"]').first()).toBeVisible();
    await expect(overlay).toContainText("Kinvote");

    await say("noyau arrête d'écouter");
    await expect(overlay).toBeHidden();
    expect(await page.evaluate(() => window.testMic.getTracks().map((track) => track.readyState))).toEqual(["ended"]);
    await context.close();
  });
}
