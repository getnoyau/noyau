// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Built at runtime so secret scanners do not mistake the fixture for a real bot token.
const TOKEN = ["123456789", "x".repeat(35)].join(":");
const BOT = { id: 123456789, username: "ada_noyau_bot", name: "Ada's Noyau", link: "https://t.me/ada_noyau_bot" };

// Settings > Telegram against a mocked API: connect a bot, link an account with a one-time code, unlink, remove.
function mockTelegram(page, profile) {
  const state = { configured: false, chats: [], calls: [], codeUsed: false };
  const status = () => ({
    configured: state.configured,
    allowed: true,
    bot: state.configured ? BOT : null,
    chats: state.chats,
    linkPending: false,
    mode: "polling",
    webhookAvailable: false,
    running: state.configured,
    error: null,
    lastPollAt: state.configured ? "2026-12-07T09:30:00.000Z" : null,
    activity: state.configured ? [{ at: "2026-12-07T09:31:00.000Z", action: "telegram.message.sent" }, { at: "2026-12-07T09:30:00.000Z", action: "telegram.bot.connected" }] : [],
  });
  return page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body = {};
    if (path.startsWith("/api/telegram")) state.calls.push({ method, path, body: request.postDataJSON?.() ?? null });
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/telegram" && method === "GET") {
      // The code is "sent" to the bot once the founder has seen it.
      if (state.codeShown && !state.codeUsed && state.calls.filter((call) => call.path === "/api/telegram").length > 3) {
        state.codeUsed = true;
        state.chats = [{ id: "4242", name: "Ada Lovelace", username: "ada", linkedAt: "2026-12-07T09:32:00.000Z" }];
      }
      body = status();
    } else if (path === "/api/telegram/bot" && method === "PUT") { state.configured = true; body = status(); }
    else if (path === "/api/telegram/bot" && method === "DELETE") { state.configured = false; state.chats = []; body = status(); }
    else if (path === "/api/telegram/link-code") { state.codeShown = true; body = { code: "K7QM2XWP", expiresAt: Date.now() + 600_000, link: `https://t.me/${BOT.username}?start=K7QM2XWP` }; }
    else if (path.startsWith("/api/telegram/chats/") && method === "DELETE") { state.chats = []; body = status(); }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  }).then(() => state);
}

for (const [label, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`connects a bot, links an account with a code and unlinks it (${label}, ${theme})`, async ({ page, context }) => {
      await allowClipboard(context);
      await page.setViewportSize(viewport);
      await seedStorage(page, { lang: "en" });
      const profile = { id: "owner", name: "Ada", theme, primary: true, role: "admin", hasPassword: true };
      const state = await mockTelegram(page, profile);
      const audit = async () => expect(await auditUi(page, { scope: ".nytg", ...(viewport.width < 600 ? { touchMin: 40 } : {}) })).toEqual([]);
      const shot = (name) => page.locator(".nytg").screenshot({ path: test.info().outputPath(`telegram-${name}-${label}-${theme}.png`) });

      await page.goto("/?view=settings&section=telegram");
      const token = page.getByLabel("Bot token");
      await expect(token).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("link", { name: "Open @BotFather" })).toHaveAttribute("href", "https://t.me/BotFather");
      await audit();
      await shot("connect");

      await token.fill(TOKEN);
      await expect(token).toHaveAttribute("type", "password");
      await page.getByRole("button", { name: "Connect bot" }).click();
      await expect(page.getByText("@ada_noyau_bot")).toBeVisible();
      expect(state.calls.find((call) => call.method === "PUT").body).toEqual({ token: TOKEN });
      await expect(page.locator(".nytg")).not.toContainText(TOKEN);
      await expect(page.getByText("No Telegram account linked yet.")).toBeVisible();
      await audit();

      await page.getByRole("button", { name: "Link my Telegram" }).click();
      const reveal = page.getByRole("status").filter({ hasText: "K7QM2XWP" });
      await expect(reveal).toContainText("Send this code to @ada_noyau_bot");
      await expect(page.getByRole("link", { name: "Open link" })).toHaveAttribute("href", "https://t.me/ada_noyau_bot?start=K7QM2XWP");
      await page.getByRole("button", { name: "Copy", exact: true }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("K7QM2XWP");
      await audit();
      await shot("code");

      // The list refreshes while the code is shown; the code disappears once the account is linked.
      await expect(page.getByText("Ada Lovelace")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("K7QM2XWP")).toHaveCount(0);
      await page.getByText("Recent activity").click();
      await expect(page.locator(".nytg-activity")).toContainText("Message sent to an agent");
      await page.getByText("Bot commands").click();
      await expect(page.locator(".nytg-commands")).toContainText("/new project: task");
      await audit();
      await shot("linked");

      const row = page.locator(".nya-token", { hasText: "Ada Lovelace" });
      await row.getByRole("button", { name: "Unlink" }).click();
      await row.getByRole("button", { name: "Confirm unlink" }).click();
      await expect(page.getByText("Ada Lovelace")).toHaveCount(0);
      expect(state.calls.some((call) => call.method === "DELETE" && call.path === "/api/telegram/chats/4242")).toBe(true);

      await page.getByRole("button", { name: "Remove bot" }).click();
      await page.getByRole("button", { name: "Confirm removal" }).click();
      await expect(page.getByLabel("Bot token")).toBeVisible();
    });
  }
}
