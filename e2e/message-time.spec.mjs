// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

test.use({ locale: "en-US" });

test("thread timestamps stay short in English, full date on hover", async ({ page }) => {
  await page.addInitScript(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 9, 5).getTime();
    window.fixtureStatus = "idle";
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Old request", at: new Date(now.getFullYear() - 1, 0, 3, 23, 13).getTime() },
      { direction: "out", kind: "reply", text: "Old answer", at: today - 3 * 86400000 },
      { direction: "in", kind: "founder", text: "Today request", at: today },
    ];
  });
  await page.goto("/e2e/agent-conversation.html");
  const times = page.locator(".agent-chat-feed time.agent-chat-time");
  await expect(times).toHaveCount(3);
  const texts = await times.allTextContents();
  expect(texts[0]).toMatch(/^Jan 3, \d{4}$/);
  expect(texts[1]).toMatch(/^[A-Z][a-z]{2} 9:05\sAM$/);
  expect(texts[2]).toMatch(/^9:05\sAM$/);
  await expect(times.last()).toHaveAttribute("title", /at 9:05\sAM/);
  await page.screenshot({ path: shotPath("thread-times-en.png") });
});
