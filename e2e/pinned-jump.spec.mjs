// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ locale: "en-US" });

const START_AT = Date.UTC(2026, 10, 1, 9);
const atOf = (i) => START_AT + i * 60_000;
// Pins written by earlier versions: the id holds a position in the list that no longer means anything.
const oldPin = (i) => ({ id: `msg-out-199-${atOf(i)}`, at: atOf(i), direction: "out", preview: `Answer ${i}`, pinnedAt: new Date(atOf(i)).toISOString() });

// A server with `count` messages that, like the real one, never pages back past the last 200.
async function openConversation(page, { count = 60, pins = [], terminalView = false, width = 1280, theme = "noyau" } = {}) {
  await page.setViewportSize({ width, height: 800 });
  await seedStorage(page, { lang: "en" });
  await page.addInitScript(({ count, pins, startAt, terminalView }) => {
    const WINDOW_MAX = 200;
    window.fixtureStatus = "idle";
    window.fixturePinStrip = true;
    window.fixtureTerminalView = terminalView;
    window.serverPins = pins;
    window.fixtureSession = { pinnedMessages: pins };
    window.requests = [];
    const message = (i) => ({ direction: i % 2 ? "out" : "in", kind: i % 2 ? "reply" : "founder", text: `${i % 2 ? "Answer" : "Question"} ${i}\n\n${"a line of text ".repeat(30)}`, at: startAt + i * 60_000, final: true });
    window.serverMessages = Array.from({ length: count }, (_, i) => message(i));
    window.addMessages = (more) => { for (let i = 0; i < more; i += 1) window.serverMessages.push(message(window.serverMessages.length)); };
    window.fixtureApi = (url, options) => {
      const path = url.split("/").slice(4).join("/");
      if (path.startsWith("conversation?")) {
        const limit = Number(url.split("limit=")[1]);
        window.requests.push(limit);
        const shown = window.serverMessages.slice(-WINDOW_MAX);
        return Promise.resolve({ available: true, partial: true, total: shown.length, messages: shown.slice(-limit), pinnedMessages: window.serverPins });
      }
      const around = path.match(/^pins\/([^/]+)\/messages$/);
      if (around) {
        window.requests.push("around");
        const pin = window.serverPins.find((item) => item.id === decodeURIComponent(around[1]));
        const index = window.serverMessages.findIndex((item) => item.at === pin.at);
        return Promise.resolve({ messages: index < 0 ? [] : window.serverMessages.slice(Math.max(0, index - 10), index + 11) });
      }
      if (path === "pins") {
        const { messageId, ...pin } = JSON.parse(options.body);
        window.serverPins = [{ id: messageId, ...pin }, ...window.serverPins];
        return Promise.resolve({ pinnedMessages: window.serverPins });
      }
      if (path.startsWith("pins/")) {
        window.serverPins = window.serverPins.filter((item) => item.id !== decodeURIComponent(path.slice(5)));
        return Promise.resolve({ pinnedMessages: window.serverPins });
      }
      return undefined;
    };
  }, { count, pins, startAt: START_AT, terminalView });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  await page.addStyleTag({ content: ".agent-chat-layout{flex:none!important;height:600px!important}" });
}

const bubble = (page, i) => page.locator("article.agent-chat-message").filter({ hasText: new RegExp(`(Answer|Question) ${i}\\b`) });

async function clickPin(page) {
  await page.locator(".terminal-pins-btn").click();
  await page.locator(".terminal-pin-jump").first().click();
}

async function expectJumpedTo(page, i) {
  const target = bubble(page, i);
  await expect(target).toHaveClass(/is-pin-flash/);
  await expect(target).toBeInViewport();
  const isCentred = () => target.evaluate((el) => { const box = el.getBoundingClientRect(); const feed = el.closest(".agent-chat-feed").getBoundingClientRect(); return box.top >= feed.top && box.bottom <= feed.bottom; });
  await expect.poll(isCentred).toBe(true);
}

for (const width of [1280, 390]) {
  test(`pin a message, push it out of the loaded page, click the pin: it scrolls into view (${width}px)`, async ({ page }) => {
    await openConversation(page, { width });
    await bubble(page, 59).hover();
    await bubble(page, 59).getByRole("button", { name: "Pin message" }).click();
    await expect(page.locator(".terminal-pins-btn")).toContainText("1");
    await page.evaluate(() => { window.addMessages(70); document.dispatchEvent(new Event("visibilitychange")); });
    await expect(bubble(page, 129)).toBeVisible();
    await expect(bubble(page, 59)).toHaveCount(0);
    await clickPin(page);
    await expectJumpedTo(page, 59);
    await expect(bubble(page, 59)).toHaveClass(/is-pinned/);
  });

  test(`an old index-based pin out of the loaded page: older pages load until it shows (${width}px)`, async ({ page }) => {
    await openConversation(page, { count: 130, pins: [oldPin(59)], width });
    await expect(bubble(page, 129)).toBeVisible();
    await expect(bubble(page, 59)).toHaveCount(0);
    await clickPin(page);
    await expectJumpedTo(page, 59);
    await expect(bubble(page, 59)).toHaveClass(/is-pinned/);
    expect(await page.evaluate(() => window.requests)).toEqual(expect.arrayContaining([20, 40, 80]));
    expect(await page.evaluate(() => window.requests.includes("around"))).toBe(false);
    expect(await auditUi(page, { scope: ".agent-chat-feed" })).toEqual([]);
    await page.screenshot({ path: shotPath(`pin-paged-${width}.png`) });
  });

  test(`a pin older than the server's window opens with its neighbours and a gap line (${width}px)`, async ({ page }) => {
    await openConversation(page, { count: 1100, pins: [oldPin(63)], width });
    await expect(bubble(page, 1099)).toBeVisible();
    await clickPin(page);
    await expectJumpedTo(page, 63);
    const gap = page.locator(".agent-chat-context-marker.kind-gap");
    await expect(gap).toHaveText("More messages here, not loaded");
    await page.screenshot({ path: shotPath(`pin-window-${width}.png`) });
    await gap.scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: ".agent-chat-feed" })).toEqual([]);
    await page.screenshot({ path: shotPath(`pin-gap-${width}.png`) });
  });

  test(`a pin whose message is really gone says so (${width}px)`, async ({ page }) => {
    await openConversation(page, { count: 60, pins: [{ ...oldPin(1), at: START_AT - 1 }], width });
    await expect(bubble(page, 59)).toBeVisible();
    await clickPin(page);
    const notice = page.getByRole("status").filter({ hasText: "This pinned message is no longer in the conversation history." });
    await expect(notice).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-bottom" })).toEqual([]);
    await page.screenshot({ path: shotPath(`pin-gone-${width}.png`) });
    await expect(notice).toHaveCount(0, { timeout: 8_000 });
  });
}

test("an old index-based pin is removed from its message", async ({ page }) => {
  await openConversation(page, { pins: [oldPin(59)] });
  await expect(bubble(page, 59)).toHaveClass(/is-pinned/);
  await bubble(page, 59).hover();
  await bubble(page, 59).getByRole("button", { name: "Unpin message" }).click();
  await expect(bubble(page, 59)).not.toHaveClass(/is-pinned/);
  expect(await page.evaluate(() => window.serverPins)).toEqual([]);
});

test("the jump holds when the agent writes afterwards", async ({ page }) => {
  await openConversation(page, { count: 130, pins: [oldPin(121)] });
  await expect(bubble(page, 129)).toBeVisible();
  await clickPin(page);
  await expectJumpedTo(page, 121);
  await page.evaluate(() => { window.addMessages(2); document.dispatchEvent(new Event("visibilitychange")); });
  await expect(bubble(page, 131)).toHaveCount(1);
  await expect(bubble(page, 121)).toBeInViewport();
  await expect(bubble(page, 131)).not.toBeInViewport();
});

test("from the terminal view, the pin opens the conversation and jumps", async ({ page }) => {
  await openConversation(page, { count: 130, pins: [oldPin(59)], terminalView: true });
  await expect(page.locator(".agent-chat-feed")).toHaveCount(0);
  await clickPin(page);
  await expectJumpedTo(page, 59);
});
