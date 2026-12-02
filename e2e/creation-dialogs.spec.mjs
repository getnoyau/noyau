// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Fenêtres de création (Nouvel agent, Nouvelle équipe) et mode « pendant que l'agent travaille » du compositeur, en démo.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.describe.configure({ timeout: 180_000 });

async function open(page, theme, session = null) {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); });
  await page.goto(`/?demo=1${session ? `&session=${session}` : ""}${theme === "light" ? "&theme=light" : ""}`);
  await expect(page.locator('[data-tour="new-agent"]:visible, .ny-m-new:visible, .agent-chat-compose').first()).toBeVisible({ timeout: 30_000 });
}

async function openNewAgent(page) {
  await page.locator('[data-tour="new-agent"]:visible, .ny-m-new:visible').first().click();
  const item = page.locator('[data-new="agent"]:visible').first();
  if (await item.isVisible().catch(() => false)) await item.click();
  const modal = page.getByRole("dialog", { name: "Nouvel agent" });
  await expect(modal).toBeVisible();
  return modal;
}

for (const [width, height, tag] of [[1280, 860, "bureau"], [390, 844, "tel"]]) for (const theme of ["dark", "light"]) {
  test(`Nouvel agent : cartes de moteur et audit (${tag}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme);
    const modal = await openNewAgent(page);
    const cards = modal.locator(".ny-engine-tile");
    await expect(cards).toHaveCount(4);
    const claude = cards.filter({ hasText: "Claude" });
    await expect(claude.locator(".ny-engine-state")).toHaveText(/restant|Prêt|Déconnecté/);
    await claude.click();
    await expect(claude).toHaveAttribute("aria-pressed", "true");
    await expect(cards.filter({ hasText: "Codex" })).toHaveAttribute("aria-pressed", "false");
    await expect(modal.locator(".ny-engine-tile.selected")).toHaveCount(1);
    if (width < 760) {
      const box = await modal.boundingBox();
      expect(box.width).toBe(width);
      expect(box.height).toBe(height);
    }
    const primary = modal.locator(".ny-modal-actions .ny-btn--primary");
    await expect(primary).toBeInViewport();
    expect(await auditUi(page, { scope: ".new-agent-modal" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-${tag}-${theme}.png`, animations: "disabled" });
    await modal.getByText("Plus de moteurs").click();
    await expect(modal.locator(".more-engines")).toHaveAttribute("open", "");
    expect(await auditUi(page, { scope: ".new-agent-modal" })).toEqual([]);
    await modal.locator(".ny-modal-body").evaluate((body) => { body.scrollTop = body.scrollHeight; });
    await expect(primary).toBeInViewport();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/agent-${tag}-${theme}-bas.png`, animations: "disabled" });
    await modal.getByRole("button", { name: "Fermer" }).click();
    await expect(modal).toBeHidden();
  });

  test(`Nouvelle équipe : moteurs en cartes et audit (${tag}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:team-launch", { detail: {} })));
    const modal = page.getByRole("dialog", { name: "Nouvelle équipe" });
    await expect(modal).toBeVisible();
    const engines = modal.getByRole("radiogroup", { name: /Moteur par défaut/ });
    await engines.getByRole("radio", { name: /Codex/ }).click();
    await expect(engines.getByRole("radio", { name: /Codex/ })).toHaveAttribute("aria-checked", "true");
    await modal.getByRole("button", { name: /Front/ }).click();
    await modal.getByRole("button", { name: /Tests/ }).click();
    const member = modal.locator(".team-card").first().getByRole("radiogroup", { name: "Moteur" });
    await expect(member.getByRole("radio", { name: "Codex" })).toHaveAttribute("aria-checked", "true");
    await member.getByRole("radio", { name: "Claude" }).click();
    await expect(member.getByRole("radio", { name: "Claude" })).toHaveAttribute("aria-checked", "true");
    expect(await auditUi(page, { scope: ".team-launch" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/equipe-${tag}-${theme}.png`, animations: "disabled" });
  });

  test(`Compositeur : Pilotage | File sans saut, « Plus tard » à l'horloge (${tag}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme, "demo-atlas-checkout");
    const box = page.locator(".agent-chat-compose textarea").first();
    await box.click();
    await box.fill("Vérifie le panier");
    const more = page.locator(".agent-chat-more-tools:visible");
    if (await more.count()) await more.first().click();
    const scope = (await more.count()) ? ".agent-chat-tools-layer" : ".agent-chat-actions";
    const modes = page.getByRole("radiogroup", { name: "Pendant que l'agent travaille" });
    const later = page.getByRole("button", { name: "Mettre en file d'attente pour plus tard" });
    await expect(later).toBeVisible();
    // La feuille d'outils glisse à l'ouverture au téléphone : mesurer une fois l'animation finie.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
    // L'horloge, pas les trois points réservés à « Plus d'options ».
    await expect(later.locator("svg circle")).toHaveCount(1);
    const before = await later.boundingBox();
    await modes.getByRole("radio", { name: /File/ }).click();
    await expect(modes.getByRole("radio", { name: /File/ })).toHaveAttribute("aria-checked", "true");
    await expect(modes.getByRole("radio", { name: /Pilotage/ })).toHaveAttribute("aria-checked", "false");
    await expect(later).toBeVisible();
    expect(await later.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => localStorage.getItem("noyau:busy-send-mode"))).toBe("queue");
    // Le voile de la feuille d'outils couvre tout l'écran par construction : il ne compte pas comme un contrôle qui chevauche.
    expect(await auditUi(page, { scope, ignore: [".agent-chat-tools-backdrop"] })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/barre-${tag}-${theme}.png`, animations: "disabled" });
    await modes.getByRole("radio", { name: /Pilotage/ }).click();
    await expect(modes.getByRole("radio", { name: /Pilotage/ })).toHaveAttribute("aria-checked", "true");
    expect(await later.boundingBox()).toEqual(before);
  });
}
