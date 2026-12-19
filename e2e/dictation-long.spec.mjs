// SPDX-License-Identifier: AGPL-3.0-only
// A long dictation stays whole and visible: real server and microphone link, a fake recogniser says what the test writes.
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
const emit = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
process.stdin.on("data", () => {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); fs.rmSync(file); } catch { return; }
  // The preview grows word by word, then the sentence is closed.
  const words = text.split(" ");
  for (let count = 5; count < words.length; count += 5) emit({ type: "partial", text: words.slice(0, count).join(" ") });
  emit({ type: "final", text });
});
process.stdin.on("end", () => process.exit(0));
`;
// Numbered words: a missing, repeated or misplaced one shows at once.
const SENTENCES = Array.from({ length: 6 }, (_, sentence) => Array.from({ length: 40 }, (_, word) => `mot${sentence * 40 + word + 1}`).join(" "));

let noyau;
let agent;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  await fs.writeFile(path.join(noyau.directory, "bin", "python3"), FAKE_RECOGNISER, { mode: 0o700 });
  const voice = path.join(noyau.directory, "voice");
  await Promise.all(["vosk-model-small-fr-0.22", "piper", "voices"].map((name) => fs.mkdir(path.join(voice, name), { recursive: true })));
  await Promise.all(["piper/piper", "voices/fr_FR-siwis-medium.onnx"].map((name) => fs.writeFile(path.join(voice, name), "")));
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  agent = await noyau.createSession(context, "Agent Atlas");
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

async function say(text) {
  const target = path.join(noyau.directory, "say");
  await fs.writeFile(`${target}.tmp`, text);
  await fs.rename(`${target}.tmp`, target);
}

const hiddenBelow = (field) => field.evaluate((element) => Math.round(element.scrollHeight - element.scrollTop - element.clientHeight));

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`every word of a long dictation lands in the message and stays in view, ${label}`, async ({ browser }) => {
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
        return output.stream;
      };
    });
    const page = await context.newPage();
    await page.goto(`${noyau.url}/?session=${agent}`);
    const field = page.locator(".agent-conversation textarea").first();
    await page.locator(".agent-chat-dictate").first().click({ timeout: 20_000 });
    await expect(page.locator(".voice-overlay")).toContainText("Dictating");

    // A first word does not make the field jump.
    const height = () => field.evaluate((element) => element.offsetHeight);
    await field.focus();
    const emptyHeight = await height();
    await field.fill("a");
    expect(Math.abs(await height() - emptyHeight)).toBeLessThanOrEqual(1);
    await field.fill("");

    for (const [index, sentence] of SENTENCES.entries()) {
      await say(sentence);
      await expect(field).toHaveValue(`${SENTENCES.slice(0, index + 1).join(" ")} `);
      await expect.poll(() => hiddenBelow(field), { message: `sentence ${index + 1} is in view` }).toBeLessThanOrEqual(2);
    }
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`dictation-long-${label}.png`) });
    expect(await auditUi(page, { scope: ".agent-chat-compose" })).toEqual([]);

    // Reading back the beginning: new words do not pull the text away.
    await field.evaluate((element) => { element.scrollTop = 0; });
    await say("la suite");
    await expect(field).toHaveValue(/mot240 la suite $/);
    expect(await field.evaluate((element) => element.scrollTop)).toBe(0);

    await page.locator(".agent-chat-dictate").first().click();
    await expect(page.locator(".voice-overlay")).toBeHidden();
    await expect(field).toHaveValue(/^mot1 .* mot240 la suite $/);
    await context.close();
  });
}
