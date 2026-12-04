// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

const long = Array.from({ length: 16 }, (_, i) => ({ direction: i % 2 ? "out" : "in", kind: i % 2 ? "reply" : "founder", text: `Message ${i}\n` + "ligne de texte ".repeat(50), at: 1700000000000 + i * 1000, final: true }));

for (const [name, size] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  test(`« Aller au dernier message » appears when scrolling up and brings back to the bottom (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript((messages) => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixtureMessages = messages; }, long);
    await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
    await page.addStyleTag({ content: `.agent-chat-layout{flex:none!important;height:${size.height - 200}px!important}` });
    const feed = page.locator(".agent-chat-feed");
    const gap = () => feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect.poll(gap).toBeLessThan(30);
    await expect(page.locator(".ny-jump-latest")).not.toHaveClass(/shown/);
    await feed.hover();
    await page.mouse.wheel(0, -2500);
    const jump = page.getByRole("button", { name: "Aller au dernier message" });
    await expect(jump).toBeVisible();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`affichage-apres-saut-${name === "bureau" ? "bureau" : "telephone"}.png`) });
    await jump.click();
    await expect.poll(gap).toBeLessThan(30);
    await expect(page.locator(".ny-jump-latest")).not.toHaveClass(/shown/);
  });
}

test("copy a whole reply from its actions", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Résume", at: 1700000000000 }, { direction: "out", kind: "reply", text: "**Fait.**\n\n- point un\n- point deux", at: 1700000001000, final: true }]; });
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  const reply = page.locator(".agent-chat-message.assistant").last();
  await reply.hover();
  await reply.getByRole("button", { name: "Copier la réponse" }).click();
  await expect(reply.getByRole("button", { name: "Réponse copiée" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("**Fait.**\n\n- point un\n- point deux");
  await expect(page.locator(".agent-chat-message.user").getByRole("button", { name: "Copier la réponse" })).toHaveCount(0);
});
