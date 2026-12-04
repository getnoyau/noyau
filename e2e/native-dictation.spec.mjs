// SPDX-License-Identifier: AGPL-3.0-only
// iPhone app: the WebView origin is local, so the voice SSE stream never reaches Noyau. What was heard must come
// back on the mic socket (?events=1) and land in the composer, from the composer mic and from the widget action.
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const { defaultBrowserType, ...iPhone } = devices["iPhone 13"];
test.use({ ...iPhone, hasTouch: true, locale: "fr-FR", launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }, permissions: ["microphone"] });

const SESSION = "demo-atlas-checkout";

async function open(page, theme = "noyau") {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:theme", value);
    localStorage.setItem("noyau:demo-theme", value);
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
    window.__noyauVoiceOverSocket = true;
    window.__voiceStreams = [];
    window.__voiceSockets = [];
    // As in the app: an EventSource opened from the page never gets a single voice event.
    const DeadEventSource = class extends EventTarget {
      constructor(url) { super(); this.url = url; this.readyState = 0; window.__voiceStreams.push(url); }
      close() { this.readyState = 2; }
    };
    Object.defineProperty(window, "EventSource", { configurable: false, get: () => DeadEventSource, set: () => {} });
    // The mic socket stands in for the server's /ws/voice; the demo keeps its own silent sockets for the rest.
    let base = window.WebSocket;
    const VoiceAware = function (url, protocols) {
      if (!String(url).includes("/ws/voice")) return new base(url, protocols);
      const voice = new EventTarget();
      Object.assign(voice, { url: String(url), readyState: 0, binaryType: "blob", audio: 0, send() { this.audio += 1; }, close() { this.readyState = 3; } });
      window.__voiceSockets.push(voice);
      setTimeout(() => { voice.readyState = 1; voice.dispatchEvent(new Event("open")); }, 20);
      return voice;
    };
    Object.assign(VoiceAware, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    Object.defineProperty(window, "WebSocket", { configurable: false, get: () => VoiceAware, set: (value) => { base = value; } });
    window.__voiceEmit = (payload) => {
      for (const socket of window.__voiceSockets) if (socket.readyState === 1) socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(payload) }));
    };
  }, theme);
  await page.goto(`/?demo=1&session=${SESSION}`);
  const mic = page.locator(".agent-chat-dictate").first();
  await expect(mic).toBeVisible({ timeout: 15000 });
  return { mic, overlay: page.locator(".voice-overlay"), field: page.locator(".agent-conversation textarea").first() };
}

const dictate = (page, text, send = false) => page.evaluate(([value, sending, session]) => window.__voiceEmit({ type: "action", action: { action: "dictate", sessionId: session, text: value, ...(sending ? { send: true } : {}) } }), [text, send, SESSION]);
const openSocket = (page) => expect.poll(() => page.evaluate(() => window.__voiceSockets.filter((socket) => socket.readyState === 1).map((socket) => new URL(socket.url, location.href).searchParams.get("events")))).toEqual(["1"]);

test("iPhone app: dictated text arrives through the mic socket and is written in the composer", async ({ page }) => {
  const { mic, overlay, field } = await open(page);
  await mic.tap();
  await expect(overlay).toBeVisible();
  await openSocket(page);
  expect(await page.evaluate(() => window.__voiceStreams.filter((url) => url.includes("/api/voice/events")))).toEqual([]);
  await page.evaluate(() => window.__voiceEmit({ type: "partial", partial: { text: "corrige le" } }));
  await expect(overlay).toContainText("corrige le");
  await dictate(page, "corrige le test du panier");
  await dictate(page, "et relance la compilation");
  await expect(field).toHaveValue(/corrige le test du panier et relance la compilation/);
  await dictate(page, "", true);
  await expect(field).toHaveValue("");
  await expect(page.locator(".agent-conversation")).toContainText("corrige le test du panier et relance la compilation");
});

test("iPhone app: the « dicter » widget action opens the agent and the text is written", async ({ page }) => {
  const { field } = await open(page);
  await page.evaluate((session) => {
    window.__noyauWidgetActions = [...(window.__noyauWidgetActions || []), { action: "dictate", session }];
    window.dispatchEvent(new Event("noyau:widget-action"));
  }, SESSION);
  await openSocket(page);
  await expect(page.locator(".agent-chat-dictate").first()).toHaveAttribute("aria-pressed", "true");
  await dictate(page, "ajoute un test de régression");
  await expect(field).toHaveValue(/ajoute un test de régression/);
});

for (const theme of ["noyau", "light"]) for (const [device, viewport] of [["telephone", { width: 390, height: 844 }], ["bureau", { width: 1280, height: 800 }]]) {
  test(`iPhone app: dictation panel fed by the socket (${device}, ${theme})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { mic, overlay, field } = await open(page, theme);
    await mic.tap();
    await openSocket(page);
    await dictate(page, "corrige le test", true);
    await expect(overlay.locator("li.sent")).toBeVisible();
    await expect(field).toHaveValue("");
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`native-dictation-${device}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".voice-overlay" })).toEqual([]);
  });
}
