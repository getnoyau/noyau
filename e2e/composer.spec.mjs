// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "idle";
    window.fixtureAssistant = "codex";
    window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Bonjour", at: 1700000000000 }];
  });
});

test("permission modes: chip, keyboard menu and toggle", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  const chip = page.getByRole("button", { name: "Autorisations : Supervisé" });
  await expect(chip).toBeVisible();
  await page.locator(".agent-chat-input textarea, textarea").first().focus();
  await page.keyboard.press("Control+Shift+A");
  const menu = page.getByRole("menu", { name: "Autorisations" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio")).toHaveCount(4);
  await expect(menu.getByRole("menuitemradio", { name: /Supervisé/ })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: shotPath("permission-menu.png") });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  expect(await page.evaluate(() => window.sessionPatch)).toEqual({ permissionMode: "auto" });
  await expect(page.getByRole("button", { name: "Autorisations : Auto" })).toBeVisible();
  await page.keyboard.press("Control+Shift+A");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

const paste = (page, text) => page.locator("textarea").first().evaluate((field, value) => {
  const data = new DataTransfer();
  data.setData("text/plain", value);
  field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

test("long paste: attached as a file, counter near the limit", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  const log = Array.from({ length: 400 }, (_, i) => `2026-11-26 10:00:${String(i % 60).padStart(2, "0")} INFO ligne ${i}`).join("\n");
  await paste(page, log);
  const chip = page.locator(".agent-chat-attachments .agent-chat-attachment.pasted");
  await expect(chip).toContainText(/collage-\d{8}-\d{6}\.log/);
  await expect(chip).toContainText("400 lignes");
  expect(await page.evaluate(() => window.uploaded[0].text.length)).toBe(log.length);
  await expect(page.locator("textarea").first()).toHaveValue("");
  await paste(page, "court");
  await expect(page.locator(".agent-chat-attachments .agent-chat-attachment")).toHaveCount(1);
  await page.locator("textarea").first().fill("x".repeat(14000));
  await expect(page.locator(".agent-chat-counter")).toContainText("14");
  await page.screenshot({ path: shotPath("composer-long-paste.png") });
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.lastSent || "")).toContain("collage-");
});

test("@: project files and templates, inserted as chips", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureFiles = ["src/main.jsx", "src/agent-conversation.jsx", "server/index.js", "README.md"];
    window.fixtureModels = [{ engine: "claude", engineLabel: "Claude", id: "claude-opus-5-5", label: "Opus 5.5" }, { engine: "codex", engineLabel: "Codex", id: "gpt-5.5-codex", label: "GPT-5.5 Codex" }];
  });
  await page.goto("/e2e/agent-conversation.html");
  const field = page.locator("textarea").first();
  await field.click();
  await field.pressSequentially("Relis @conv");
  const menu = page.getByRole("listbox", { name: "Agents, fichiers et modèles" });
  await expect(menu.getByRole("option", { name: /agent-conversation\.jsx/ })).toBeVisible();
  await expect(menu.getByText("Fichiers", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("Relis @src/agent-conversation.jsx ");
  await field.pressSequentially("avec @opus");
  await expect(menu.getByText("Modèles", { exact: true })).toBeVisible();
  await page.screenshot({ path: shotPath("composer-mention-model.png") });
  await page.keyboard.press("Tab");
  await expect(field).toHaveValue("Relis @src/agent-conversation.jsx avec @claude-opus-5-5 (model Claude) ");
  const chips = page.locator(".agent-chat-context-chips");
  await expect(chips.locator(".agent-chat-chip.file")).toContainText("agent-conversation.jsx");
  await expect(chips.locator(".agent-chat-chip.model")).toContainText("@claude-opus-5-5");
  await page.screenshot({ path: shotPath("composer-mention-chips.png") });
  await chips.getByRole("button", { name: "Retirer agent-conversation.jsx" }).click();
  await expect(field).toHaveValue("Relis avec @claude-opus-5-5 (model Claude) ");
});

test("editing from here sends the agent back before the message", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Première demande", at: 1700000000000 },
      { direction: "out", kind: "reply", text: "Première réponse", at: 1700000001000 },
      { direction: "in", kind: "founder", text: "Refais le menu", at: 1700000002000 },
      { direction: "out", kind: "reply", text: "Menu refait.", at: 1700000003000 },
    ];
  });
  await page.goto("/e2e/agent-conversation.html");
  const target = page.locator(".agent-chat-message.user").filter({ hasText: "Refais le menu" });
  await target.hover();
  await target.getByRole("button", { name: "Modifier à partir d’ici" }).click();
  const field = page.getByLabel("Message à l’agent");
  await expect(field).toHaveValue("Refais le menu");
  await expect(page.getByRole("status").filter({ hasText: "oublie la suite" })).toBeVisible();
  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(page.locator(".agent-chat-rewinding")).toHaveCount(0);
  await target.hover();
  await target.getByRole("button", { name: "Modifier à partir d’ici" }).click();
  // startRewind focuses and moves the caret on the next frame; filling before that appends instead of replacing.
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Refais le menu");
  await field.fill("Refais le menu en bleu");
  await expect(page.locator(".agent-chat-message.rewind-dropped")).toHaveText(/Menu refait/);
  await expect(page.locator(".agent-chat-message.rewind-dropped")).toHaveCount(1);
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("thread-rewind.png") });
  await field.press("Enter");
  await expect.poll(() => page.evaluate(() => window.rewound)).toEqual({ at: 1700000002000, original: "Refais le menu", text: "Refais le menu en bleu" });
  await expect(field).toHaveValue("");
  expect(await page.evaluate(() => window.lastSent)).toBeUndefined();
});

