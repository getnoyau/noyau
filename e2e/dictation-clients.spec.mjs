// SPDX-License-Identifier: AGPL-3.0-only
// Dictation belongs to the window that started it. Real server and real microphone link; only the recogniser is fake:
// it says what the test writes in a file, and like Vosk it closes a pending sentence when its input ends.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.describe.configure({ mode: "serial" });

const FAKE_RECOGNISER = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const file = (name) => path.join(process.env.NOYAU_DATA_DIR, name);
const take = (name) => { try { const text = fs.readFileSync(file(name), "utf8"); fs.rmSync(file(name)); return text; } catch { return ""; } };
const emit = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
let pending = "";
process.stdin.on("data", () => {
  const partial = take("say-partial");
  if (partial) { pending = partial; emit({ type: "partial", text: partial }); }
  const final = take("say-final");
  if (final) { pending = ""; emit({ type: "final", text: final }); }
});
process.stdin.on("end", () => { if (pending) emit({ type: "final", text: pending }); process.exit(0); });
`;

let noyau;
const agents = {};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(90_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n" });
  await fs.writeFile(path.join(noyau.directory, "bin", "python3"), FAKE_RECOGNISER, { mode: 0o700 });
  // The French model alone, without spoken answers: what most machines have.
  await fs.mkdir(path.join(noyau.directory, "voice", "vosk-model-small-fr-0.22"), { recursive: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  agents.first = await noyau.createSession(context, "Agent Atlas");
  agents.second = await noyau.createSession(context, "Agent Boréal");
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

// Atomic: the recogniser never reads a half-written sentence.
async function say(text, kind = "final") {
  const target = path.join(noyau.directory, `say-${kind}`);
  await fs.writeFile(`${target}.tmp`, text);
  await fs.rename(`${target}.tmp`, target);
}

// One device of the same person: its own cookies, storage and window. The interface is in English, the only model in French.
async function openDevice(browser, viewport = DESKTOP_VIEWPORT, agent = agents.first) {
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
  const mic = page.locator(".agent-chat-dictate").first();
  await expect(mic).toBeVisible({ timeout: 20_000 });
  return { context, page, mic, overlay: page.locator(".voice-overlay"), field: page.locator(".agent-conversation textarea").first() };
}

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`dictation stays in the window that started it, ${label}`, async ({ browser }) => {
    const [mine, other] = await Promise.all([openDevice(browser, viewport), openDevice(browser)]);
    await mine.mic.click();
    await expect(mine.overlay).toContainText("Dictating");
    await expect(mine.mic).toHaveAttribute("aria-pressed", "true");
    // French model under an English interface: it just listens in French, nothing to install.
    await expect(mine.overlay).toContainText("Listening in French.");
    await expect(mine.overlay).toContainText("envoie");
    await expect(mine.page.getByText(/not installed|voice-install/)).toHaveCount(0);

    await say("corrige le test du panier");
    await expect(mine.field).toHaveValue(/corrige le test du panier/);
    await waitForAnimations(mine.page);
    await mine.page.screenshot({ path: shotPath(`dictation-clients-${label}.png`) });
    expect(await auditUi(mine.page, { scope: ".voice-overlay" })).toEqual([]);

    // Stopped in the middle of a sentence: the words already shown are written too.
    await say("et relance la compilation", "partial");
    await expect(mine.overlay).toContainText("et relance la compilation");
    await mine.mic.click();
    await expect(mine.field).toHaveValue(/corrige le test du panier et relance la compilation/);
    await expect(mine.overlay).toBeHidden();

    await expect(other.overlay).toHaveCount(0);
    await expect(other.mic).toHaveAttribute("aria-pressed", "false");
    await expect(other.field).toHaveValue("");
    await Promise.all([mine.context.close(), other.context.close()]);
  });
}

test("dictating from another window moves the dictation there", async ({ browser }) => {
  const [first, second] = await Promise.all([openDevice(browser), openDevice(browser)]);
  await first.mic.click();
  await expect(first.overlay).toBeVisible();
  await second.mic.click();
  await expect(second.overlay).toBeVisible();
  await expect(first.overlay).toBeHidden();
  await expect(first.mic).toHaveAttribute("aria-pressed", "false");
  await say("ajoute un test");
  await expect(second.field).toHaveValue(/ajoute un test/);
  await expect(first.field).toHaveValue("");
  await expect(first.page.getByRole("dialog")).toHaveCount(0);
  await Promise.all([first.context.close(), second.context.close()]);
});

test("the dictation follows the agent on screen, and waits in the draft when no message field is", async ({ browser }) => {
  const { context, page, mic, overlay, field } = await openDevice(browser);
  await mic.click();
  await expect(overlay).toContainText("Agent Atlas");
  await page.locator(`.ny-sidebar [data-thread-id="${agents.second}"]`).first().click();
  await expect(overlay).toContainText("Agent Boréal");
  await say("vérifie les journaux");
  await expect(field).toHaveValue(/vérifie les journaux/);

  await page.locator(".ny-sidebar").getByRole("button", { name: /^Home/ }).first().click();
  await expect(field).toHaveCount(0);
  await say("puis pousse la branche");
  await expect(overlay).toContainText("puis pousse la branche");
  await page.locator(`.ny-sidebar [data-thread-id="${agents.second}"]`).first().click();
  await expect(field).toHaveValue(/vérifie les journaux puis pousse la branche/);
  await context.close();
});

test("a microphone link reopened after a server restart dictates to the same agent again", async ({ browser }) => {
  const { context, page } = await openDevice(browser);
  // The restarted server knows nothing: the reopened link alone must bring the dictation back.
  const dictation = await page.evaluate((agent) => new Promise((resolve) => {
    const socket = new WebSocket(`wss://${location.host}/ws/voice?client=reopened&lang=en,fr&events=1&session=${agent}`);
    socket.onmessage = (event) => {
      const { type, state } = JSON.parse(event.data);
      if (type === "state") { resolve([state.listening, state.dictation, state.language]); socket.close(); }
    };
    socket.onclose = () => resolve("closed");
  }), agents.first);
  expect(dictation).toEqual([true, agents.first, "fr"]);
  await context.close();
});

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`the dictation language is offered once several models are installed, ${label}`, async ({ browser }) => {
    await fs.mkdir(path.join(noyau.directory, "voice", "vosk-model-small-en-us-0.15"), { recursive: true });
    const { context, page } = await openDevice(browser, viewport);
    await page.goto(`${noyau.url}/?view=settings&section=machine`);
    const picker = page.getByRole("button", { name: /Dictation language/ });
    await picker.scrollIntoViewIfNeeded();
    await picker.click();
    await expect(page.getByRole("option")).toHaveText(["Automatic", "Français", "English"]);
    await page.getByRole("option", { name: "Français" }).click();
    await expect(picker).toContainText("Français");
    expect(await page.evaluate(() => localStorage.getItem("noyau:dictation-lang"))).toBe("fr");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`dictation-language-${label}.png`) });
    expect(await auditUi(page, { scope: "#reglages-machine" })).toEqual([]);
    await context.close();
  });
}
