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

async function open(page, { width, theme, persona = "developer" }) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 860 });
  await page.addInitScript(({ engine, persona }) => {
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:appearance", JSON.stringify({ persona }));
    window.fixtureStatus = "available";
    window.fixtureEngine = engine;
    window.fixtureEngineCards = [{ id: "claude", label: "Claude", used: 42 }, { id: "codex", label: "Codex", used: 88 }];
    window.fixtureAccounts = [{ id: "team", name: "Équipe", connected: true, identityKnown: true }];
    window.fixtureSession = { usage: { model: "claude-opus-5-5-20261201", contextPercent: 64 } };
  }, { engine, persona });
  await page.goto(`/e2e/agent-conversation-themed.html?theme=${theme}`);
  const composer = page.getByLabel("Message à l’agent");
  await composer.waitFor();
  if (width < 760) await composer.click();
}

const pills = (page) => page.locator(".agent-chat-actions .composer-pill");

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`model, reasoning and permission pills (${width}px, ${theme})`, async ({ page }) => {
    await open(page, { width, theme });
    const model = page.locator(".agent-chat-actions .composer-pill.engine-chip");
    const effort = page.locator(".agent-chat-actions .effort-pill");
    await expect(model).toContainText("Opus 5.5");
    // Several Claude accounts: the pill names the one in use.
    await expect(model).toContainText("Compte principal");
    await expect(model.locator(".ny-engine-mark")).toBeVisible();
    await expect(model).toHaveAttribute("title", /En cours : claude-opus-5-5-20261201/);
    await expect(effort).toHaveAttribute("aria-label", "Réflexion : Élevé");
    // One row, one height: 28 px on desktop, 40 px touch targets on phone.
    const boxes = await pills(page).evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map((r) => ({ h: Math.round(r.height), c: Math.round(r.top + r.height / 2) })));
    expect(boxes.length).toBe(3);
    for (const box of boxes) expect(box.h).toBe(width < 760 ? 40 : 28);
    expect(new Set(boxes.map((box) => box.c)).size).toBe(1);
    await page.screenshot({ path: shotPath(`composer-pills-${width}-${theme}.png`), animations: "disabled" });
    expect(await auditUi(page, { scope: ".agent-chat-bottom", touchMin: width < 760 ? 40 : 24 })).toEqual([]);

    // Model drop-up: grouped by engine with quota, anchored above its pill.
    await model.click();
    const menu = page.getByRole("menu", { name: "Modèle" });
    await expect(menu).toBeVisible();
    await expect(menu.locator(".ny-dropup-title").filter({ hasText: "Codex" })).toContainText("88 % utilisé");
    await expect(menu.getByRole("menuitemradio", { name: /^Opus 5.5/ })).toHaveAttribute("aria-checked", "true");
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
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("menu", { name: "Modèle" }).getByRole("menuitemradio", { name: /^GPT-6/ }).click();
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
