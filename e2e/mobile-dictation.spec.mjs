// SPDX-License-Identifier: AGPL-3.0-only
// Phone dictation: the mic never opens the keyboard, the panel stays in view (keyboard, silence), "envoie" sends.
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Observe that dictation remains active during silence.
const SILENCE_OBSERVATION_MS = 8000;

const { defaultBrowserType, ...iPhone } = devices["iPhone 13"];
test.use({ ...iPhone, hasTouch: true, locale: "fr-FR", launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }, permissions: ["microphone"] });

const SESSION = "demo-atlas-checkout";

// The demo has no voice server: a fake event stream plays what the server sends, and a fake visual viewport plays the iOS keyboard.
async function open(page, theme = "noyau") {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:theme", value);
    localStorage.setItem("noyau:demo-theme", value);
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
    window.__voiceSources = [];
    const FakeEventSource = class extends EventTarget {
      constructor(url) { super(); this.url = url; this.readyState = 1; window.__voiceSources.push(this); }
      close() { this.readyState = 2; }
    };
    // The demo installs its own silent EventSource later: keep ours.
    Object.defineProperty(window, "EventSource", { configurable: false, get: () => FakeEventSource, set: () => {} });
    window.__voiceEmit = (payload) => { for (const source of window.__voiceSources) if (source.url.includes("/api/voice/events")) source.onmessage?.({ data: JSON.stringify(payload) }); };
    const viewport = new EventTarget();
    Object.assign(viewport, { offsetTop: 0, offsetLeft: 0, scale: 1, get width() { return innerWidth; }, height: 0 });
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => viewport });
    window.__keyboard = (offsetTop) => { viewport.offsetTop = offsetTop; viewport.dispatchEvent(new Event("scroll")); viewport.dispatchEvent(new Event("resize")); };
  }, theme);
  await page.goto(`/?demo=1&session=${SESSION}`);
  const mic = page.locator(".agent-chat-dictate").first();
  await expect(mic).toBeVisible({ timeout: 15000 });
  return { mic, overlay: page.locator(".voice-overlay"), field: page.locator(".agent-conversation textarea").first() };
}

const dictate = (page, text, send = false) => page.evaluate(([value, sending, session]) => window.__voiceEmit({ type: "action", action: { action: "dictate", sessionId: session, text: value, ...(sending ? { send: true } : {}) } }), [text, send, SESSION]);
const fieldFocused = (page) => page.evaluate(() => document.activeElement?.matches?.(".agent-conversation textarea") || false);

test("mobile dictation: the mic and the dictated text do not open the keyboard", async ({ page }) => {
  const { mic, overlay, field } = await open(page);
  // The field had the keyboard: tapping the mic puts it away instead of keeping it.
  await field.tap();
  expect(await fieldFocused(page)).toBe(true);
  await mic.tap();
  await expect(overlay).toBeVisible();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  expect(await fieldFocused(page)).toBe(false);
  await dictate(page, "corrige le test du panier");
  await dictate(page, "et relance la compilation");
  await expect(field).toHaveValue(/corrige le test du panier et relance la compilation/);
  expect(await fieldFocused(page)).toBe(false);
});

test("mobile dictation: the panel stays visible with the keyboard open", async ({ page }) => {
  const { mic, overlay } = await open(page);
  await mic.tap();
  await expect(overlay).toBeVisible();
  const before = await overlay.boundingBox();
  // iOS pans the page 320 px up for the keyboard: the panel follows the visible area.
  await page.evaluate(() => window.__keyboard(320));
  await expect.poll(async () => (await overlay.boundingBox()).y).toBeGreaterThanOrEqual(before.y + 320);
  await page.evaluate(() => window.__keyboard(0));
  await expect.poll(async () => Math.round((await overlay.boundingBox()).y)).toBe(8);
});

test("mobile dictation: silence does not close the panel", async ({ page }) => {
  const { mic, overlay } = await open(page);
  await mic.tap();
  await expect(overlay).toBeVisible();
  await dictate(page, "première phrase");
  // Nothing heard for a while, or only a whisper: dictation is still on, the panel still there.
  await page.evaluate(() => window.__voiceEmit({ type: "partial", partial: { text: "" } }));
  await page.waitForTimeout(SILENCE_OBSERVATION_MS);
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("Dictée pour");
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await dictate(page, "deuxième phrase");
  await expect(page.locator(".agent-conversation textarea").first()).toHaveValue(/première phrase deuxième phrase/);
});

test("mobile dictation: « envoie » at the end sends the message", async ({ page }) => {
  const { mic, overlay, field } = await open(page);
  await mic.tap();
  await dictate(page, "corrige le test du panier");
  await expect(field).toHaveValue(/corrige le test du panier/);
  // The server strips the final send word and flags the sentence (apps/server/dictation-commands.js).
  await dictate(page, "puis pousse la branche", true);
  await expect(field).toHaveValue("");
  await expect(page.locator(".agent-conversation")).toContainText("corrige le test du panier puis pousse la branche");
  await expect(overlay.locator(".voice-overlay-events li.sent").first()).toContainText("Envoyé : « puis pousse la branche »");
  expect(await fieldFocused(page)).toBe(false);
  // A bare "envoie" sends what is already written.
  await dictate(page, "vérifie aussi les logs");
  await dictate(page, "", true);
  await expect(field).toHaveValue("");
  await expect(page.locator(".agent-conversation")).toContainText("vérifie aussi les logs");
  await expect(overlay).toContainText("Message envoyé");
});

test("mobile dictation: the send button works after dictation", async ({ page }) => {
  const { mic, overlay, field } = await open(page);
  await mic.tap();
  await dictate(page, "ajoute un test de régression");
  await expect(field).toHaveValue(/ajoute un test de régression/);
  await page.getByRole("button", { name: "Arrêter la dictée" }).tap();
  await expect(overlay).toBeHidden();
  const sendButton = page.locator(".agent-conversation button[type=submit]").last();
  await expect(sendButton).toBeEnabled();
  await sendButton.tap();
  await expect(field).toHaveValue("");
  await expect(page.locator(".agent-conversation")).toContainText("ajoute un test de régression");
});

for (const theme of ["noyau", "light"]) {
  test(`mobile dictation: panel with send instruction and confirmation, ${theme}`, async ({ page }) => {
    const { mic, overlay } = await open(page, theme);
    await mic.tap();
    await expect(overlay.locator(".voice-overlay-hint")).toHaveText("Dites « envoie » à la fin pour envoyer.");
    await dictate(page, "corrige le test", true);
    await expect(overlay.locator("li.sent")).toBeVisible();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-mobile-send-${theme}.png`) });
    expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
  });
}
