// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";

const old = [
  { direction: "in", kind: "founder", text: "Peux-tu vérifier le déploiement ?", at: 1700000000000 },
  { direction: "out", kind: "reply", text: "Je regarde les journaux du service.", at: 1700000001000 },
];
const fresh = [...old,
  { direction: "out", kind: "reply", text: "Le service redémarre correctement, les journaux sont propres.", at: 1700000600000, final: true },
  { direction: "in", kind: "founder", text: "Parfait, merci.", at: 1700000700000 },
];

// Stale local copy (returning to an unread conversation) and slowed API.
async function openStale(page, { delay, messages, age = 3600_000 }) {
  await page.addInitScript(({ old, messages, delay, age }) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:conversations:default", JSON.stringify({ test: { messages: old, available: true, limit: 60, total: old.length, savedAt: Date.now() - age } }));
    window.fixtureConversationDelay = delay;
    window.fixtureMessages = messages;
  }, { old, messages, delay, age });
  await page.goto("/e2e/agent-conversation.html");
}

for (const [name, viewport] of [["bureau", { width: 1280, height: 800 }], ["telephone", { width: 390, height: 844 }]]) {
  test(`visible resync then new messages (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStale(page, { delay: 2500, messages: fresh });
    const feed = page.locator(".agent-chat-feed");
    await expect(feed.getByText("Je regarde les journaux du service.", { exact: true })).toBeVisible();
    const pill = page.getByRole("status").filter({ hasText: "Mise à jour de la conversation…" });
    await expect(pill).toBeVisible();
    await expect(page.locator(".agent-chat-resync-bar")).toBeVisible();
    // Capture the indicator while the delayed response is pending.
    const RESYNC_CAPTURE_WINDOW_MS = 500;
    await page.waitForTimeout(RESYNC_CAPTURE_WINDOW_MS);
    await page.screenshot({ path: shotPath(`resync-pendant-${name}.png`) });
    const news = page.getByRole("button", { name: "2 nouveaux messages" });
    await expect(news).toBeVisible({ timeout: 5000 });
    await expect(page.locator(".agent-chat-resync-bar")).toHaveCount(0);
    await expect(feed.getByText("Parfait, merci.")).toBeVisible();
    await page.screenshot({ path: shotPath(`resync-apres-${name}.png`) });
    await news.click();
    await expect(news).toHaveCount(0);
  });
}

test("nothing new: brief \"À jour\" then it disappears", async ({ page }) => {
  await openStale(page, { delay: 1200, messages: old });
  await expect(page.getByText("Mise à jour de la conversation…")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "À jour" })).toBeVisible({ timeout: 4000 });
  await expect(page.locator(".agent-chat-resync")).toHaveCount(0, { timeout: 4000 });
});

test("stale copy: only the end of the thread is requested again", async ({ page }) => {
  await openStale(page, { delay: 50, messages: old });
  await expect.poll(() => page.evaluate(() => window.conversationUrls?.[0] || "")).toContain("limit=20");
});

test("fast response with nothing new: no flickering indicator", async ({ page }) => {
  await openStale(page, { delay: 0, messages: old });
  await expect(page.locator(".agent-chat-feed").getByText("Je regarde les journaux du service.", { exact: true })).toBeVisible();
  // Observe the fast response for a flickering indicator.
  const NO_FLICKER_WINDOW_MS = 400;
  await page.waitForTimeout(NO_FLICKER_WINDOW_MS);
  await expect(page.locator(".agent-chat-resync")).toHaveCount(0);
});

test("recently viewed conversation: no \"Mise à jour\" on return, only the new messages", async ({ page }) => {
  await openStale(page, { delay: 2500, messages: fresh, age: 60_000 });
  await expect(page.locator(".agent-chat-feed").getByText("Je regarde les journaux du service.", { exact: true })).toBeVisible();
  // Observe that a recently viewed conversation shows no indicator.
  const NO_INDICATOR_WINDOW_MS = 1200;
  await page.waitForTimeout(NO_INDICATOR_WINDOW_MS);
  await expect(page.getByText("Mise à jour de la conversation…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "2 nouveaux messages" })).toBeVisible({ timeout: 5000 });
});
