// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const engine = {
  models: [
    { id: "opus", label: "Opus 5.5", efforts: ["low", "medium", "high", "max"], defaultEffort: "high", note: "Le plus capable", contextTokens: 1000000 },
    { id: "sonnet", label: "Sonnet 5.5", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    { id: "haiku", label: "Haiku 5.5", efforts: ["medium"], defaultEffort: "medium" },
  ],
  defaults: { modelId: "sonnet", effort: "medium", label: "Sonnet 5.5" },
  current: { model: "opus", effort: "high", label: "Opus 5.5", accountId: null },
  catalogs: { codex: { models: [{ id: "gpt-6", label: "GPT-6", efforts: ["medium", "high"], defaultEffort: "medium" }], defaults: { modelId: "gpt-6" } } },
};

async function open(page, { width, theme, persona = "developer", current = engine.current }) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 860 });
  await page.addInitScript(({ engine, persona }) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:appearance", JSON.stringify({ persona }));
    window.fixtureStatus = "available";
    window.fixtureEngine = engine;
    window.fixtureEngineCards = [{ id: "claude", label: "Claude", used: 42 }, { id: "codex", label: "Codex", used: 88 }];
    window.fixtureAccounts = [{ id: "team", name: "Équipe", connected: true, identityKnown: true }];
    window.fixtureSession = { usage: { model: "claude-opus-5-5-20261201", contextPercent: 64 } };
  }, { engine: { ...engine, current }, persona });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const composer = page.getByLabel("Message à l’agent");
  await composer.waitFor();
  if (width < 760) await composer.click();
}

const pills = (page) => page.locator(".agent-chat-actions .composer-pill");

test("the model pill says which model runs when it is not the one chosen", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau", current: { ...engine.current, model: "opus", label: "Sonnet 5.5", differs: true, chosenLabel: "Opus 5.5" } });
  const model = page.locator(".agent-chat-actions .composer-pill.engine-chip");
  await expect(model).toHaveText("Sonnet 5.5");
  await expect(model).toHaveAttribute("title", /Modèle en cours : Sonnet 5\.5\. Modèle choisi : Opus 5\.5/);
  await expect(model.locator(".engine-chip-differs")).toBeVisible();
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`model, reasoning and permission pills (${width}px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme });
    const model = page.locator(".agent-chat-actions .composer-pill.engine-chip");
    const effort = page.locator(".agent-chat-actions .effort-pill");
    // Only the model name: the account stays inside the menu.
    await expect(model).toHaveText("Opus 5.5");
    await expect(model.locator(".ny-engine-mark")).toBeVisible();
    // The exact running id stays readable in the title, with no mark when it is the model chosen.
    await expect(model).toHaveAttribute("title", /En cours : claude-opus-5-5-20261201/);
    await expect(model.locator(".engine-chip-differs")).toHaveCount(0);
    await expect(effort).toHaveAttribute("aria-label", "Réflexion : Élevé");
    // One row, one height: 28 px on desktop, 40 px touch targets on phone.
    const boxes = await pills(page).evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((r) => ({ h: Math.round(r.height), c: Math.round(r.top + r.height / 2) })));
    expect(boxes.length).toBe(3);
    for (const box of boxes) expect(box.h).toBe(width < 760 ? 40 : 28);
    expect(new Set(boxes.map((box) => box.c)).size).toBe(1);
    await page.screenshot({ path: shotPath(`composer-pills-${width}-${theme}.png`), animations: "disabled" });
    expect(await auditUi(page, { scope: ".agent-chat-bottom", touchMin: width < 760 ? 40 : 24 })).toEqual([]);

    // No glyph cut by the pills: each label's line box holds its descenders.
    const clipped = await pills(page).evaluateAll((items) => items.flatMap((item) => [...item.querySelectorAll(":scope > span")]).filter((span) => span.scrollHeight > span.clientHeight + 0.5).map((span) => span.textContent));
    expect(clipped).toEqual([]);

    // Model drop-up: engine tabs with their quota, the current engine's models one per line, anchored above its pill.
    await model.click();
    const menu = page.getByRole("menu", { name: "Modèle" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Modèles Codex" })).toContainText("88%");
    await expect(menu.getByRole("menuitemradio", { name: /^Opus 5.5/ })).toHaveAttribute("aria-checked", "true");
    await expect(menu.getByRole("menuitemradio", { name: /^Opus 5.5/ })).toHaveAttribute("title", "Le plus capable");
    await expect(menu.getByRole("menuitemradio", { name: /^GPT-6/ })).toHaveCount(0);
    await expect(menu.locator(".ny-dropup-account")).toHaveText("Compte principal");
    const rowHeights = await menu.locator(".ny-dropup-model").evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
    for (const height of rowHeights) expect(height).toBeLessThanOrEqual(width < 760 ? 44 : 34);
    const [menuBox, pillBox] = [await menu.boundingBox(), await model.boundingBox()];
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(pillBox.y);
    expect(menuBox.y).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: shotPath(`composer-pills-model-${width}-${theme}.png`), animations: "disabled" });
    expect(await auditUi(page, { scope: ".ny-dropup", touchMin: width < 760 ? 40 : 24 })).toEqual([]);
    // Escape closes it and gives the focus back to the pill.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(model).toBeFocused();

    // Another model keeps the level when it supports it.
    await model.click();
    await menu.getByRole("menuitemradio", { name: /^Sonnet 5.5/ }).click();
    await expect.poll(() => page.evaluate(() => window.engineApplied)).toEqual({ model: "sonnet", effort: "high" });
    await expect(model).toContainText("Sonnet 5.5");

    // Reasoning drop-up: the model's own levels, with a gauge.
    await effort.click();
    const levels = page.getByRole("menu", { name: "Effort de réflexion" });
    await expect(levels.getByRole("menuitemradio")).toHaveCount(4);
    await expect(levels.locator(".ny-level-gauge")).toHaveCount(3);
    await page.screenshot({ path: shotPath(`composer-pills-effort-${width}-${theme}.png`), animations: "disabled" });
    expect(await auditUi(page, { scope: ".ny-dropup", touchMin: width < 760 ? 40 : 24 })).toEqual([]);
    await levels.getByRole("menuitemradio", { name: "Faible" }).click();
    await expect.poll(() => page.evaluate(() => window.engineApplied)).toEqual({ model: "sonnet", effort: "low" });

    // A model without levels has no reasoning pill.
    await model.click();
    await menu.getByRole("menuitemradio", { name: /^Haiku 5.5/ }).click();
    await expect(effort).toHaveCount(0);
  });
}

test("another engine's model hands the conversation over after confirmation", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau" });
  await page.locator(".agent-chat-actions .engine-chip").click();
  const menu = page.getByRole("menu", { name: "Modèle" });
  await menu.getByRole("menuitem", { name: "Modèles Codex" }).click();
  await expect(menu.locator(".ny-dropup-note")).toContainText("transmet la conversation à Codex");
  page.once("dialog", (dialog) => dialog.accept());
  await menu.getByRole("menuitemradio", { name: /^GPT-6/ }).click();
  await expect.poll(() => page.evaluate(() => window.engineSwitched)).toEqual({ engine: "codex", model: "gpt-6", effort: "medium" });
});

test("the full dialog stays one click away for the account", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau" });
  await page.locator(".agent-chat-actions .engine-chip").click();
  await page.getByRole("menuitem", { name: "Plus d’options et compte…" }).click();
  const dialog = page.getByRole("dialog", { name: "Moteur et modèle" });
  await expect(dialog.getByLabel("Compte Claude")).toBeVisible();
});

test("plain words for a non-developer profile", async ({ page }) => {
  await open(page, { width: 1280, theme: "noyau", persona: "builder" });
  const effort = page.locator(".agent-chat-actions .effort-pill");
  await expect(effort).toHaveAttribute("title", "Niveau de réflexion");
  await effort.click();
  await expect(page.getByRole("menu", { name: "Niveau de réflexion" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".agent-chat-actions .engine-chip").click();
  await expect(page.getByRole("menu", { name: "Modèle" })).not.toContainText("1000k");
});

test("a long catalogue stays within 60 % of the screen and scrolls inside", async ({ page }) => {
  const many = { ...engine, models: Array.from({ length: 24 }, (_, index) => ({ id: `m${index}`, label: `Modèle ${index + 1}`, efforts: ["medium"], defaultEffort: "medium", note: "Une description" })), current: { model: "m3", effort: "medium", label: "Modèle 4" } };
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.addInitScript(({ many }) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "available";
    window.fixtureEngine = many;
  }, { many });
  await page.goto("/e2e/agent-conversation-themed.html?theme=noyau");
  await page.locator(".agent-chat-actions .engine-chip").click();
  const menu = page.getByRole("menu", { name: "Modèle" });
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box.height).toBeLessThanOrEqual(600 + 1);
  expect(await menu.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
});

// A suggestion next to the pills: Send stays on the row, the hint and the pills give up room first.
for (const width of [1280, 390]) test(`suggestion hint keeps Send on the pills row (${width}px)`, async ({ page }) => {
  await page.addInitScript(() => {
    window.fixtureNextPrompt = [{ suggestion: "Vérifie quel envoi est parti une deuxième fois sur ces adresses et si elles sont bloquées.", source: "ai" }];
    // Every tool shown: the row has to give up room.
    localStorage.setItem("noyau:composer-tools-v2", JSON.stringify({ dictate: true, attach: true, engine: true, permissions: true, task: true, note: true, markdown: true, later: true, plan: true, delegate: true }));
  });
  await open(page, { width, theme: "noyau" });
  if (width < 760) await page.locator(".agent-chat-compose textarea").blur();
  await expect(page.locator(".agent-chat-compose textarea")).toHaveAttribute("placeholder", /deuxième fois/);
  const row = page.locator(".agent-chat-actions");
  const send = row.locator(".agent-chat-send");
  const pill = row.locator(".engine-chip");
  const [sendBox, pillBox, rowBox] = [await send.boundingBox(), await pill.boundingBox(), await row.boundingBox()];
  expect(Math.abs((sendBox.y + sendBox.height / 2) - (pillBox.y + pillBox.height / 2))).toBeLessThan(1);
  expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
  await page.screenshot({ path: shotPath(`composer-pills-suggestion-${width}.png`), animations: "disabled" });
  expect(await auditUi(page, { scope: ".agent-chat-bottom", touchMin: width < 760 ? 40 : 24 })).toEqual([]);
});
