// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });

// The demo has no secret request: wrap the demo fetch so the conversation asks for one key.
async function askForKey(page) {
  await page.addInitScript(() => {
    const native = window.fetch.bind(window);
    let current = native;
    async function withSecret(input, init) {
      const url = new URL(typeof input === "string" ? input : input.url, location.href);
      if (!url.pathname.startsWith("/api/")) return native(input, init);
      const response = await current(input, init);
      if (!/^\/api\/sessions\/[^/]+\/conversation$/.test(url.pathname)) return response;
      const body = await response.json();
      return new Response(JSON.stringify({ ...body, secretRequest: { id: "reoon-key-5", title: "Clé API Reoon" } }), { status: response.status, headers: { "content-type": "application/json" } });
    }
    Object.defineProperty(window, "fetch", { configurable: true, get: () => withSecret, set: (next) => { current = next; } });
  });
}

test("a declined key request stays hidden after the terminal and back, and after a reload", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await askForKey(page);
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const card = page.locator(".agent-chat-secret-card");
  // The first load of the conversation, slow when every worker starts.
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("Clé API Reoon");
  await card.getByRole("button", { name: "Refuser" }).click();
  await expect(card).toHaveCount(0);

  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Afficher le terminal" }).click();
  await expect(page.locator(".terminal-page.conversation-mode")).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir à la conversation" }).click({ timeout: 15_000 });
  await expect(page.locator(".terminal-page.conversation-mode")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(card).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".terminal-page.conversation-mode")).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(card).toHaveCount(0);
});
