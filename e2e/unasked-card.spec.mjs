// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// The summary of what an agent did without asking stays where it happened: it must not sit at the bottom for ever.
const MINUTE_MS = 60_000;
const startMs = 1_700_000_000_000;
const messages = Array.from({ length: 8 }, (_, index) => [
  { direction: "in", kind: "founder", text: `Check the shop page number ${index + 1}`, at: startMs + index * 10 * MINUTE_MS },
  { direction: "out", kind: "reply", text: `Page ${index + 1} is checked.\n\nThe basket, the prices and the delivery text are right.`, at: startMs + (index * 10 + 5) * MINUTE_MS },
]).flat();
const unasked = { sessionId: "test", count: 16, kinds: { "sign-in": 15, system: 1 } };

const publish = (page, item) => page.evaluate(async (value) => {
  const { publishComputer } = await import("/src/screen-control/setup-store.js");
  publishComputer({ unasked: [value] });
}, item);
const before = (card) => card.evaluate((node) => node.previousElementSibling?.textContent || "");

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`the summary stays at its last action, on one line, ${width} px ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((list) => { localStorage.setItem("noyau:lang", "en"); window.fixtureStatus = "idle"; window.fixtureMessages = list; }, messages);
    await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
    // Bounded like the app's: without it the whole page scrolls instead of the thread, and nothing follows the end.
    await page.addStyleTag({ content: ".agent-chat-layout{flex:none!important;height:600px!important}" });
    await expect(page.locator(".agent-chat-feed")).toContainText("Page 8 is checked.");
    const card = page.getByTestId("screen-unasked-card");

    // Done during the second exchange: later messages are already below it, so the end of the thread is free.
    await publish(page, { ...unasked, atMs: startMs + 16 * MINUTE_MS });
    await expect(card).toContainText("16 actions done without asking");
    expect(await before(card)).toContain("Page 2 is checked.");
    await expect(card).not.toBeInViewport();

    // A new action moves it to its own time.
    await publish(page, { ...unasked, count: 17, atMs: startMs + 76 * MINUTE_MS });
    await expect(card).toContainText("17 actions done without asking");
    expect(await before(card)).toContain("Page 8 is checked.");
    await expect(card).toBeInViewport();
    expect((await card.boundingBox()).height).toBeLessThanOrEqual(48);
    // On a phone the arrow alone says that the line opens the log.
    await expect(card.locator(".nyds-unasked-open > svg path")).toHaveCount(1);
    const title = card.locator("strong");
    expect(await title.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    expect(await auditUi(page, { scope: "[data-testid=screen-unasked-card]" })).toEqual([]);
    await card.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: shotPath(`unasked-card-${width}-${theme}.png`) });
  });
}
