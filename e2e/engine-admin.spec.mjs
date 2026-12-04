// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { startFakeOllama } from "./fake-ollama.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Administration > Moteurs on an isolated server, with a fake Ollama (OLLAMA_HOST): nothing touches the real Ollama.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
let noyau;
let fake;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  fake = await startFakeOllama({ stepMs: 120, steps: 12 });
  process.env.OLLAMA_HOST = fake.url;
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
});
test.afterAll(async () => { await noyau?.stop(); await fake?.close(); delete process.env.OLLAMA_HOST; });

// Administration: one section at a time, Moteurs (#admin-moteurs) or Ollama (#admin-ollama).
async function openPanel(browser, viewport = { width: 1440, height: 900 }, lang = "fr", section = "moteurs") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  if (lang !== "fr") await context.addInitScript((value) => localStorage.setItem("noyau:lang", value), lang);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=admin&section=${section}`);
  const panel = page.locator("#admin-moteurs");
  const ollama = page.locator("#admin-ollama");
  await expect(section === "ollama" ? ollama : panel).toBeVisible({ timeout: 30_000 });
  return { context, page, panel, ollama };
}

test("engines: detected active by default, a switched-off engine is no longer offered", async ({ browser }) => {
  const { context, page, panel } = await openPanel(browser);
  const claude = panel.getByRole("switch", { name: "Activer Claude Code" });
  const codex = panel.getByRole("switch", { name: "Activer Codex" });
  await expect(claude).toHaveAttribute("aria-checked", "true");
  await expect(codex).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByRole("switch", { name: "Activer Antigravity" })).toHaveAttribute("aria-checked", "false");
  await expect(panel.getByRole("switch", { name: "Activer OpenCode" })).toHaveAttribute("aria-checked", "false");
  await expect(panel.getByRole("switch", { name: "Activer Ollama" })).toHaveAttribute("aria-checked", "true");

  await codex.click();
  await expect(codex).toHaveAttribute("aria-checked", "false");
  const status = await noyau.api(context, "GET", "/api/sessions");
  expect(status.disabledEngines).toContain("codex");
  await expect(noyau.api(context, "POST", "/api/sessions", { name: "Refusé", assistant: "codex", cwd: noyau.directory })).rejects.toThrow(/403/);
  const setup = await noyau.api(context, "GET", "/api/setup/status");
  expect(setup.agents.map((agent) => agent.id)).not.toContain("codex");

  await page.goto(`${noyau.url}/`);
  const skip = page.getByRole("button", { name: "Passer l'assistant" });
  if (await skip.isVisible({ timeout: 10_000 }).catch(() => false)) await skip.click();
  await page.locator('[data-tour="new-agent"]:visible').first().click({ timeout: 30_000 });
  const item = page.locator('[role="menuitem"][data-new="agent"]:visible').first();
  if (await item.isVisible({ timeout: 2_000 }).catch(() => false)) await item.click();
  const modal = page.locator(".new-agent-modal").first();
  await expect(modal).toBeVisible();
  await expect(modal.locator(".assistant-choice")).toContainText("Claude");
  await expect(modal.locator(".assistant-choice")).not.toContainText("Codex");
  if (SHOTS) await page.screenshot({ path: shotPath(`moteurs-creation-sans-codex.png`, SHOTS) });
  await page.keyboard.press("Escape");

  await noyau.api(context, "PUT", "/api/admin/engines/codex", { enabled: true });
  expect((await noyau.api(context, "GET", "/api/sessions")).disabledEngines).not.toContain("codex");
  await context.close();
});

test("Ollama missing: a clear state, the install command, then Revérifier", async ({ browser }) => {
  const port = Number(new URL(fake.url).port);
  await fake.close();
  const { context, page, ollama } = await openPanel(browser, undefined, "fr", "ollama");
  await expect(ollama.getByRole("status")).toContainText("Ollama n'est pas installé ou ne répond pas");
  await expect(ollama).not.toContainText("ECONNREFUSED");
  await expect(ollama.locator(".nyol-command code").first()).toHaveText("curl -fsSL https://ollama.com/install.sh | sh");
  await expect(ollama.getByRole("link", { name: "ollama.com/download" })).toBeVisible();
  await expect(ollama.getByRole("heading", { name: /Modèles installés/ })).toHaveCount(0);
  await expect(ollama.getByRole("heading", { name: "Installer un modèle" })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: shotPath(`ollama-absent-1440.png`, SHOTS), fullPage: true });
  fake = await startFakeOllama({ stepMs: 120, steps: 12, port });
  await ollama.getByRole("button", { name: "Revérifier" }).click();
  await expect(ollama.getByRole("status").first()).toContainText("Ollama est prêt", { timeout: 15_000 });
  await expect(ollama.getByRole("heading", { name: /Modèles installés/ })).toBeVisible();
  await context.close();
});

test("Ollama: installed models, suggestions, tracked download, cancel, delete", async ({ browser }) => {
  const { context, page, ollama: panel } = await openPanel(browser, undefined, "fr", "ollama");
  await expect(panel.getByRole("status").first()).toContainText(`Version 0.12.0 · ${fake.url}`);
  const row = panel.getByRole("row").filter({ hasText: "qwen2.5-coder:7b" });
  await expect(row).toContainText("7.6B");
  await expect(row).toContainText("Q4_K_M");
  await expect(row).toContainText("qwen2");
  await expect(row).toContainText("32 k jetons");
  await expect(panel.getByRole("row").filter({ hasText: "llama3.2:3b" })).toContainText("128 k jetons");
  const suggestion = panel.getByRole("button", { name: "Choisir qwen2.5-coder:1.5b" });
  // A machine with a big GPU (CI host) ranks larger models first: open the full list when needed.
  await expect(panel.getByRole("list", { name: "Modèles de code conseillés" }).getByRole("button").first()).toBeVisible();
  if (!(await suggestion.count())) await panel.getByRole("button", { name: /^Voir les \d+ modèles$/ }).click();
  await expect(suggestion).toContainText("1 Go à télécharger");
  await expect(suggestion).toContainText(/2 Go de (VRAM|mémoire) conseillés/);
  if (SHOTS) await page.screenshot({ path: shotPath(`ollama-pret-1440.png`, SHOTS), fullPage: true });

  await suggestion.click();
  const input = panel.getByLabel("Nom du modèle");
  await expect(input).toHaveValue("qwen2.5-coder:1.5b");
  await expect(panel.locator(".nyol-command-block code")).toHaveText(`OLLAMA_HOST=${fake.url} ollama pull qwen2.5-coder:1.5b`);
  await panel.getByRole("button", { name: "Télécharger" }).click();
  const pull = panel.getByRole("status", { name: "Téléchargement de qwen2.5-coder:1.5b" });
  await expect(pull.locator("progress")).toBeVisible();
  await expect(pull).toContainText("%");
  if (SHOTS) await page.screenshot({ path: shotPath(`ollama-telechargement.png`, SHOTS) });
  await expect(pull).toContainText("Installé", { timeout: 20_000 });
  await expect(panel.getByRole("row").filter({ hasText: "qwen2.5-coder:1.5b" })).toBeVisible({ timeout: 10_000 });

  await input.fill("lent-modele:70b");
  await panel.getByRole("button", { name: "Télécharger" }).click();
  const slow = panel.getByRole("status", { name: "Téléchargement de lent-modele:70b" });
  await expect(slow).toContainText("%");
  await slow.getByRole("button", { name: "Annuler" }).click();
  await expect(slow).toContainText("Annulé", { timeout: 10_000 });
  expect(fake.state.models.some((model) => model.name === "lent-modele:70b")).toBe(false);

  await panel.getByRole("button", { name: "Supprimer qwen2.5-coder:1.5b" }).click();
  await panel.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(panel.getByRole("row").filter({ hasText: "qwen2.5-coder:1.5b" })).toHaveCount(0, { timeout: 10_000 });
  expect(fake.state.models.some((model) => model.name === "qwen2.5-coder:1.5b")).toBe(false);
  await context.close();
});

test("Ollama: address and key in Avancé, the key never comes back to the browser", async ({ browser }) => {
  const { context, ollama: panel } = await openPanel(browser, undefined, "fr", "ollama");
  await panel.getByText("Avancé : adresse et clé d'accès").click();
  const key = panel.getByLabel("Clé d'accès (si ton Ollama est derrière un proxy)");
  await panel.getByLabel("Adresse d'Ollama").fill(fake.url);
  await key.fill("cle-de-test-123");
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect(key).toHaveAttribute("placeholder", /Clé enregistrée/);
  const view = await noyau.api(context, "GET", "/api/admin/engines");
  expect(JSON.stringify(view)).not.toContain("cle-de-test-123");
  expect(view.ollama.config).toEqual({ baseUrl: fake.url, custom: true, hasKey: true });
  expect(fake.state.requests.at(-1).authorization).toBe("Bearer cle-de-test-123");
  await panel.getByRole("button", { name: "Retirer la clé" }).click();
  await expect(panel.getByRole("button", { name: "Retirer la clé" })).toHaveCount(0);
  await context.close();
});

test("phone 390 px: readable, no overflow, 44 px targets", async ({ browser }) => {
  const { context, page, panel, ollama } = await openPanel(browser, { width: 390, height: 844 }, "fr", "ollama");
  await expect(ollama.getByRole("row").filter({ hasText: "qwen2.5-coder:7b" })).toBeVisible();
  expect(await page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  for (const button of [ollama.getByRole("button", { name: "Télécharger" }), ollama.getByRole("button", { name: "Revérifier" }), ollama.getByRole("button", { name: "Supprimer qwen2.5-coder:7b" })]) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await ollama.evaluate((root) => [...root.querySelectorAll("*")].filter((node) => node.getBoundingClientRect().right > root.getBoundingClientRect().right + 1).map((node) => node.className || node.tagName));
  expect(overflow).toEqual([]);
  await page.goto(`${noyau.url}/?view=admin&section=moteurs`);
  const sw = (await panel.getByRole("switch", { name: "Activer Claude Code" }).boundingBox());
  expect(sw.height).toBeLessThan(32);
  if (SHOTS) {
    await ollama.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shotPath("ollama-390.png", SHOTS), fullPage: true });
  }
  await context.close();
});

test("English: Ollama panel without French", async ({ browser }) => {
  const { context, page, ollama } = await openPanel(browser, { width: 1440, height: 900 }, "en", "ollama");
  await expect(ollama.getByRole("status").first()).toContainText("Ollama is ready");
  await expect(ollama.locator(".nyol-command-block code")).toHaveText(`OLLAMA_HOST=${fake.url} ollama pull <model>`);
  await ollama.locator("summary").click();
  const text = await ollama.innerText();
  expect(text).toContain("4.4 GB");
  expect(text).not.toMatch(/\b(Go|Mo)\b/);
  expect(text).not.toMatch(/[àâçéèêîôûù]|\b(de|le|la|les|des|une|pour|modèle|jetons)\b/i);
  if (SHOTS) await page.screenshot({ path: shotPath(`ollama-en-1440.png`, SHOTS), fullPage: true });
  await context.close();
});
