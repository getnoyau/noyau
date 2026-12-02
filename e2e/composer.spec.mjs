// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "idle";
    window.fixtureAssistant = "codex";
    window.fixtureMessages = [{ direction: "in", kind: "founder", text: "Bonjour", at: 1700000000000 }];
  });
});

test("modes d'autorisation : puce, menu clavier et bascule", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  const chip = page.getByRole("button", { name: "Autorisations : Supervisé" });
  await expect(chip).toBeVisible();
  await page.locator(".agent-chat-input textarea, textarea").first().focus();
  await page.keyboard.press("Control+Shift+A");
  const menu = page.getByRole("menu", { name: "Autorisations" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio")).toHaveCount(4);
  await expect(menu.getByRole("menuitemradio", { name: /Supervisé/ })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: ".data/e2e-results/permission-menu.png" });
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

test("collage long : joint en fichier, compteur près de la limite", async ({ page }) => {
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
  await page.screenshot({ path: ".data/e2e-results/composer-long-paste.png" });
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.lastSent || "")).toContain("collage-");
});

test("@ : fichiers du projet et modèles, insérés en puces", async ({ page }) => {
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
  await page.screenshot({ path: ".data/e2e-results/composer-mention-model.png" });
  await page.keyboard.press("Tab");
  await expect(field).toHaveValue("Relis @src/agent-conversation.jsx avec @claude-opus-5-5 (modèle Claude) ");
  const chips = page.locator(".agent-chat-context-chips");
  await expect(chips.locator(".agent-chat-chip.file")).toContainText("agent-conversation.jsx");
  await expect(chips.locator(".agent-chat-chip.model")).toContainText("@claude-opus-5-5");
  await page.screenshot({ path: ".data/e2e-results/composer-mention-chips.png" });
  await chips.getByRole("button", { name: "Retirer agent-conversation.jsx" }).click();
  await expect(field).toHaveValue("Relis avec @claude-opus-5-5 (modèle Claude) ");
});

test("réserve de prompts : Ctrl+S met de côté, reprend, menu quand plusieurs", async ({ page }) => {
  await page.goto("/e2e/agent-conversation.html");
  const field = page.locator("textarea").first();
  await field.fill("Premier brouillon à garder");
  await field.press("Control+s");
  await expect(field).toHaveValue("");
  await expect(page.locator(".prompt-stash-notice")).toContainText("1 en réserve");
  await field.press("Control+s");
  await expect(field).toHaveValue("Premier brouillon à garder");
  await field.press("Control+s");
  await field.fill("Second brouillon\navec une suite");
  await field.press("Control+s");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:prompt-stash")).length)).toBe(2);
  await field.press("Control+s");
  const menu = page.getByRole("dialog", { name: "Réserve de prompts" });
  await expect(menu.getByRole("option")).toHaveCount(2);
  await expect(menu.getByRole("searchbox")).toBeFocused();
  await page.waitForTimeout(300);
  await page.screenshot({ path: ".data/e2e-results/composer-prompt-stash.png" });
  await page.keyboard.type("premier");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(field).toHaveValue("Premier brouillon à garder");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("noyau:prompt-stash")).map((entry) => entry.text))).toEqual(["Second brouillon\navec une suite"]);
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await page.getByRole("dialog", { name: "Outils du message" }).getByRole("button", { name: "Mettre de côté" }).click();
  await expect(field).toHaveValue("");
  await field.press("Control+s");
  await page.keyboard.press("Shift+Delete");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("séparateurs /clear et /compact dans le fil", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Avant", at: 1700000000000 },
      { direction: "in", kind: "founder", text: "/compact", at: 1700000010000 },
      { direction: "in", kind: "founder", text: "Après compactage", at: 1700000020000 },
      { direction: "in", kind: "founder", text: "Après la nouvelle session", at: 1700000040000 },
    ];
    window.fixtureExtra = { contextEvents: [
      { kind: "compact", manual: true, command: "/compact", at: 1700000010000 },
      { kind: "clear", manual: true, command: "/clear", at: 1700000030000 },
      { kind: "compact", auto: true, at: 1700000050000 },
    ] };
  });
  await page.goto("/e2e/agent-conversation.html");
  const feed = page.locator(".agent-chat-feed");
  await expect(feed.getByRole("separator").filter({ hasText: "Nouvelle session ici" })).toBeVisible();
  await expect(feed.getByRole("separator").filter({ hasText: "Contexte compacté ici à la demande" })).toBeVisible();
  await expect(feed.getByRole("separator").filter({ hasText: "automatiquement" })).toBeVisible();
  await expect(page.getByText("/compact", { exact: true })).toHaveCount(0);
  const order = await feed.locator(".agent-chat-context-marker, .agent-chat-message").evaluateAll((nodes) => nodes.map((node) => node.textContent.includes("Nouvelle session") ? "clear" : node.textContent.includes("à la demande") ? "compact" : node.textContent.includes("Après la nouvelle") ? "after" : node.textContent.includes("Avant") ? "before" : ""));
  expect(order.filter(Boolean).slice(0, 4)).toEqual(["before", "compact", "clear", "after"]);
  await page.screenshot({ path: ".data/e2e-results/thread-context-separators.png" });
});

test("modifier à partir d'ici renvoie l'agent avant le message", async ({ page }) => {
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
  await page.waitForTimeout(250);
  await page.screenshot({ path: ".data/e2e-results/thread-rewind.png" });
  await field.press("Enter");
  await expect.poll(() => page.evaluate(() => window.rewound)).toEqual({ at: 1700000002000, original: "Refais le menu", text: "Refais le menu en bleu" });
  await expect(field).toHaveValue("");
  expect(await page.evaluate(() => window.lastSent)).toBeUndefined();
});

test("prochain prompt suggéré : Tab reprend, Échap écarte", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Corrige le menu", at: 1700000000000 },
      { direction: "out", kind: "reply", text: "Menu corrigé, build vert.\n\nVeux-tu que je lance les tests e2e ?", at: 1700000001000 },
    ];
    window.fixtureNextPrompt = [
      { suggestion: "Oui, vas-y.", source: "heuristic", pending: true },
      { suggestion: "Lance les tests e2e puis pousse la branche.", source: "ai" },
    ];
  });
  await page.goto("/e2e/agent-conversation.html");
  const field = page.getByLabel("Message à l’agent");
  await expect(field).toHaveAttribute("placeholder", "Oui, vas-y.");
  await expect(field).toHaveAttribute("placeholder", "Lance les tests e2e puis pousse la branche.", { timeout: 8000 });
  await expect(page.locator(".agent-chat-next-prompt.source-ai")).toBeVisible();
  await page.waitForTimeout(250);
  await page.screenshot({ path: ".data/e2e-results/composer-next-prompt.png" });
  await field.focus();
  await field.press("Tab");
  await expect(field).toHaveValue("Lance les tests e2e puis pousse la branche.");
  await expect(page.locator(".agent-chat-next-prompt")).toHaveCount(0);
  await field.fill("");
  await expect(page.locator(".agent-chat-next-prompt")).toBeVisible();
  await field.press("Escape");
  await expect(page.locator(".agent-chat-next-prompt")).toHaveCount(0);
  await expect(field).toHaveAttribute("placeholder", /Écrire à/);
  await field.press("Tab");
  await expect(field).toHaveValue("");
});

test("« # » cite une PR en puce, l'agent reçoit le titre ; puce PR de l'en-tête", async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureStatus = "idle";
    window.fixturePrs = [
      { number: 42, title: "Corriger le build (CI)", state: "OPEN", author: "alex", head: "fix/build", base: "main", checks: { state: "passed" } },
      { number: 7, title: "Refonte du menu", state: "MERGED", author: "alex", head: "menu", base: "main", checks: { state: "failed" } },
    ];
    window.fixtureGitLinks = [{ number: 42, title: "Corriger le build (CI)", state: "OPEN", snapshot: { checks: { state: "pending" } } }];
    window.addEventListener("noyau:open-diff", (event) => { window.openedDiff = event.detail; });
  });
  await page.goto("/e2e/agent-conversation.html");
  const box = page.getByRole("textbox").last();
  await box.click();
  await box.pressSequentially("Relis #42");
  const list = page.getByRole("listbox", { name: "Pull requests" });
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(list.getByRole("option").first()).toContainText("Corriger le build");
  await box.press("Enter");
  await expect(box).toHaveValue("Relis #42 (PR : Corriger le build CI) ");
  await expect(page.locator(".agent-chat-chip.pr")).toHaveText(/#42/);
  await page.screenshot({ path: ".data/e2e-results/composer-pr-mention.png" });

  // The configurable bar keeps « # » in « Plus d’outils » by default.
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await page.getByRole("dialog", { name: "Outils du message" }).getByRole("button", { name: "Citer une pull request" }).click();
  const picker = page.getByRole("dialog", { name: "Citer une pull request" });
  await expect(picker.getByRole("option")).toHaveCount(2);
  await page.screenshot({ path: ".data/e2e-results/composer-pr-picker.png" });
  await picker.getByRole("option").filter({ hasText: "Refonte du menu" }).click();
  await expect(picker).toHaveCount(0);
  await expect(box).toHaveValue("Relis #42 (PR : Corriger le build CI) #7 (PR : Refonte du menu) ");
  await box.press("Enter");
  await expect.poll(() => page.evaluate(() => window.lastSent)).toBe("Relis #42 (PR : Corriger le build CI) #7 (PR : Refonte du menu)");

  await page.getByRole("button", { name: "Ouvrir la PR #42 dans le panneau Git" }).click();
  expect(await page.evaluate(() => window.openedDiff)).toEqual({ sessionId: "test", tab: "prs", pr: 42 });
});

test.describe("téléphone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("prochain prompt suggéré : une pastille à toucher remplit la saisie", async ({ page }) => {
    await page.addInitScript(() => {
      window.fixtureMessages = [
        { direction: "in", kind: "founder", text: "Corrige le menu", at: 1700000000000 },
        { direction: "out", kind: "reply", text: "Menu corrigé.\n\nVeux-tu que je lance les tests e2e ?", at: 1700000001000 },
      ];
      window.fixtureNextPrompt = [{ suggestion: "Lance les tests e2e puis pousse la branche.", source: "ai" }];
    });
    await page.goto("/e2e/agent-conversation.html");
    const chip = page.locator(".agent-chat-next-use");
    await expect(chip).toBeVisible({ timeout: 8000 });
    expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(36);
    await chip.tap();
    await expect(page.getByLabel("Message à l’agent")).toHaveValue("Lance les tests e2e puis pousse la branche.");
    await expect(chip).toHaveCount(0);
  });

  test("champ vide avec suggestion masquée : Envoyer reste collé à droite", async ({ page }) => {
    await page.addInitScript(() => {
      window.fixtureMessages = [{ direction: "out", kind: "reply", text: "Fini. Je pousse ?", at: 1700000001000 }];
      window.fixtureNextPrompt = [{ suggestion: "Oui, pousse.", source: "ai" }];
    });
    await page.goto("/e2e/agent-conversation.html");
    await expect(page.getByLabel("Message à l’agent")).toHaveAttribute("placeholder", "Oui, pousse.", { timeout: 8000 });
    const row = await page.locator(".agent-chat-actions").boundingBox();
    const send = await page.locator(".agent-chat-send").boundingBox();
    expect(row.x + row.width - (send.x + send.width)).toBeLessThanOrEqual(12);
  });
});
