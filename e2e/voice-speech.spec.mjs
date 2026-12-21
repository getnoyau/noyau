// SPDX-License-Identifier: AGPL-3.0-only
// Spoken answers: off by default, turned on per device in Settings, then an answer card is also read by the browser's own
// speech synthesis (a stand-in records what it was given) and closing the card stops it. The model is a scripted stand-in.
import http from "node:http";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const ANSWER = "Two things are planned that day.";
let noyau;
let model;

const scriptedModel = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    request.on("data", () => {});
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ tool: "answer", args: { text: ANSWER } }) } }] }));
    });
  });
  server.listen(0, "127.0.0.1", () => resolve(server));
});

test.beforeAll(async () => {
  test.setTimeout(90_000);
  model = await scriptedModel();
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 600\n", env: { NOYAU_LLM_PROXY_URL: `http://127.0.0.1:${model.address().port}/v1/chat/completions` } });
});
test.afterAll(async () => { await noyau?.stop(); await new Promise((resolve) => model?.close(resolve)); });

for (const [label, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`an answer is read aloud only after this device turned it on, and closing the card stops it, ${label}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US", viewport });
    await noyau.login(context);
    await context.addInitScript(() => {
      localStorage.setItem("noyau:lang", "en");
      window.__spoken = [];
      window.__cancels = 0;
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, "speechSynthesis", { value: { speak: (utterance) => window.__spoken.push(utterance.text), cancel: () => { window.__cancels += 1; } }, configurable: true });
    });
    const page = await context.newPage();
    const voiceEvents = page.waitForResponse((response) => response.url().includes("/api/voice/events"), { timeout: 30_000 });
    await page.goto(`${noyau.url}/?view=settings&section=machine`);
    const row = page.locator("article[data-setting='voice-speak']");
    await expect(row).toContainText("Read voice answers aloud", { timeout: 20_000 });
    await voiceEvents;
    await row.scrollIntoViewIfNeeded();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`voice-speech-setting-${label}.png`) });
    expect(await auditUi(page, { scope: "article[data-setting='voice-speak']" })).toEqual([]);
    const say = (text) => page.evaluate(async (spoken) => (await (await fetch("/api/voice/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: spoken }) })).json()).command, text);
    const card = page.getByTestId("voice-answer");

    expect((await say("qu'est-ce que j'ai de prévu le 28 octobre ?")).action).toBe("answer");
    await expect(card).toContainText(ANSWER);
    expect(await page.evaluate(() => window.__spoken)).toEqual([]);
    await card.getByRole("button", { name: "Close" }).click();

    await row.getByRole("switch").click();
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect((await say("qu'est-ce que j'ai de prévu le 29 octobre ?")).action).toBe("answer");
    await expect(card).toContainText(ANSWER);
    await expect.poll(() => page.evaluate(() => window.__spoken)).toEqual([ANSWER]);
    const cancels = await page.evaluate(() => window.__cancels);
    await card.getByRole("button", { name: "Close" }).click();
    await expect.poll(() => page.evaluate(() => window.__cancels)).toBeGreaterThan(cancels);
    await context.close();
  });
}
