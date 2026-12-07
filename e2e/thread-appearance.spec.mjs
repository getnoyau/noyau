// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { richReply } from "./helpers/display-fixture.mjs";

const prose = "Le total ignorait les lignes vides parce que la fonction de somme recevait des montants indéfinis ; je filtre maintenant les lignes sans montant avant l'addition, et un test couvre le cas d'une facture entièrement vide.";

async function open(page, { width = 1600, threadWidth, threadText } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(({ reply, threadWidth, threadText }) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "idle";
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Corrige le calcul du total", at: 1700000000000 },
      { direction: "out", kind: "reply", text: reply, at: 1700000001000 },
    ];
    if (threadWidth) document.documentElement.dataset.threadWidth = threadWidth;
    if (threadText) document.documentElement.dataset.threadText = threadText;
  }, { reply: `${prose}\n\n${richReply}`, threadWidth, threadText });
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  const reply = page.locator(".agent-chat-message.assistant .agent-chat-bubble").last();
  await expect(reply).toBeVisible();
  return reply;
}

const width = (locator) => locator.evaluate((el) => el.getBoundingClientRect().width);
const fontSize = (locator) => locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

test("the thread width follows the Standard, Large or Full width setting", async ({ page }) => {
  // Standard grows with the column (80 %) between 820 and 1120 px.
  const standard = await width(await open(page));
  expect(standard).toBeLessThanOrEqual(1120);
  await page.locator(".agent-chat-layout").screenshot({ path: shotPath("affichage-apres-largeur-standard.png") });
  await page.evaluate(() => { document.documentElement.dataset.threadWidth = "wide"; });
  await waitForAnimations(page);
  const wide = await width(page.locator(".agent-chat-message.assistant .agent-chat-bubble").last());
  expect(wide).toBeGreaterThan(standard + 100);
  expect(wide).toBeLessThanOrEqual(1440);
  await page.locator(".agent-chat-layout").screenshot({ path: shotPath("affichage-apres-largeur-large.png") });
  await page.evaluate(() => { document.documentElement.dataset.threadWidth = "full"; });
  const full = await width(page.locator(".agent-chat-message.assistant .agent-chat-bubble").last());
  expect(full).toBeGreaterThan(wide);
  // The composer follows the same column as the thread.
  await expect.poll(() => page.locator(".agent-chat-bottom").evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeLessThan(40);
  await page.locator(".agent-chat-layout").screenshot({ path: shotPath("affichage-apres-largeur-pleine.png") });
});

test("the thread text size changes the messages, not the rest", async ({ page }) => {
  const normal = await fontSize(await open(page, { width: 1280 }));
  await page.evaluate(() => { document.documentElement.dataset.threadText = "large"; });
  const reply = page.locator(".agent-chat-message.assistant .agent-chat-bubble").last();
  expect(await fontSize(reply)).toBeGreaterThan(normal);
  expect(await fontSize(page.locator(".agent-chat-message.user .agent-chat-bubble"))).toBe(16);
  expect(await fontSize(page.locator(".agent-chat-code-body").first())).toBe(14);
  expect(await fontSize(page.locator(".tool-level"))).toBe(11);
  await page.locator(".agent-chat-layout").screenshot({ path: shotPath("affichage-apres-texte-grand.png") });
  await page.evaluate(() => { document.documentElement.dataset.threadText = "small"; });
  expect(await fontSize(reply)).toBe(13);
});

test("on phone the width changes nothing", async ({ page }) => {
  const narrow = await width(await open(page, { width: 390, threadWidth: "full" }));
  await page.evaluate(() => { document.documentElement.dataset.threadWidth = "comfort"; });
  expect(await width(page.locator(".agent-chat-message.assistant .agent-chat-bubble").last())).toBe(narrow);
});
