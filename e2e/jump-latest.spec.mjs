// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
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

test("a short scroll up stays put while a working agent keeps writing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript((messages) => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "working"; window.fixtureMessages = messages; }, long);
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  await page.addStyleTag({ content: ".agent-chat-layout{flex:none!important;height:600px!important}" });
  const feed = page.locator(".agent-chat-feed");
  const gap = () => feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(gap).toBeLessThan(30);
  await feed.hover();
  // Smaller than the 120 px "near the bottom" zone: the old code stayed glued and snapped back on the next output.
  await page.mouse.wheel(0, -60);
  await expect.poll(gap).toBeGreaterThan(40);
  const top = await feed.evaluate((el) => el.scrollTop);
  for (let i = 0; i < 5; i += 1) {
    await feed.evaluate((el) => { const line = document.createElement("p"); line.textContent = "streamed output"; line.style.height = "40px"; el.appendChild(line); });
    await page.waitForTimeout(60);
  }
  expect(Math.abs((await feed.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(5);
});

test("copy a whole reply from its actions", async ({ page, context }) => {
  await allowClipboard(context);
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Résume", at: 1700000000000 }, { direction: "out", kind: "reply", text: "**Fait.**\n\n- point un\n- point deux", at: 1700000001000, final: true }]; });
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  const reply = page.locator(".agent-chat-message.assistant").last();
  await reply.hover();
  await reply.getByRole("button", { name: "Copier la réponse" }).click();
  await expect(reply.getByRole("button", { name: "Réponse copiée" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("**Fait.**\n\n- point un\n- point deux");
  await expect(page.locator(".agent-chat-message.user").getByRole("button", { name: "Copier la réponse" })).toHaveCount(0);
});
