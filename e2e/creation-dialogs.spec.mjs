// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Creation windows (New agent, New team) and the composer's explicit send-later action, in demo.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.describe.configure({ timeout: 180_000 });

async function open(page, theme, session = null) {
  await seedStorage(page, { demo: true });
  await page.goto(`/?demo=1${session ? `&session=${session}` : ""}${theme === "light" ? "&theme=light" : ""}`);
  await expect(page.locator(':is([data-tour="new-agent"], .ny-m-new, .agent-chat-compose):visible').first()).toBeVisible({ timeout: 30_000 });
}

async function openNewAgent(page) {
  await page.locator('[data-tour="new-agent"]:visible, .ny-m-new:visible').first().click();
  const item = page.locator('[data-new="agent"]:visible').first();
  if (await item.isVisible().catch(() => false)) await item.click();
  const modal = page.getByRole("dialog", { name: "Nouvel agent" });
  await expect(modal).toBeVisible();
  return modal;
}

for (const [width, height, tag] of [[1280, 860, "desktop"], [390, 844, "phone"]]) for (const theme of ["dark", "light"]) {
  test(`Nouvel agent: engine cards and audit (${tag}, ${theme})`, async ({ page }) => {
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

  test(`New team: engine cards and audit (${tag}, ${theme})`, async ({ page }) => {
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

  test(`New team: only a clicked engine is strict, fallback shown (${tag}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme);
    // The server's answer when the pre-selected engine is out of quota.
    await page.evaluate(() => {
      const inner = window.fetch;
      window.fetch = async (input, init = {}) => {
        if (String(input).includes("/api/agent-tools/team") && init.method === "POST") {
          const body = JSON.parse(init.body);
          window.__teamBody = body;
          const agents = body.members.map((member, index) => ({ id: `team-${index}`, name: member.name, assistant: member.engineStrict ? member.assistant : "codex",
            ...(member.engineStrict ? {} : { engineFallback: { from: member.assistant, to: "codex", reason: `${member.assistant} quota exhausted` } }) }));
          return new Response(JSON.stringify({ success: true, topic: body.topic, agents, team: null }), { status: 201, headers: { "content-type": "application/json" } });
        }
        return inner(input, init);
      };
    });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:team-launch", { detail: {} })));
    const modal = page.getByRole("dialog", { name: "Nouvelle équipe" });
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: /Front/ }).click();
    await modal.getByRole("button", { name: /Tests/ }).click();
    await modal.locator(".team-card").nth(1).getByRole("radiogroup", { name: "Moteur" }).getByRole("radio", { name: "Antigravity" }).click();
    await modal.locator("#team-topic").fill("Checkout");
    const launch = modal.locator(".ny-modal-actions .ny-btn--primary");
    await expect(launch).toBeEnabled();
    await launch.click();
    const notice = modal.locator(".team-fallback");
    await expect(notice).toBeVisible();
    const body = await page.evaluate(() => window.__teamBody);
    expect(body.members.map((member) => [member.assistant, member.engineStrict])).toEqual([["claude", false], ["antigravity", true]]);
    await expect(notice.locator("li")).toHaveCount(1);
    await expect(notice).toContainText("tourne sur Codex : Claude n'a plus de quota.");
    await expect(notice).toBeInViewport();
    // Off the button the Launch click left the pointer on: the audit cannot read the hover colour-mix.
    await modal.locator(".ny-modal-title").hover();
    expect(await auditUi(page, { scope: ".team-launch" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/team-fallback-${tag}-${theme}.png`, animations: "disabled" });
    await modal.locator(".ny-modal-actions .ny-btn--primary").click();
    await expect(modal).toBeHidden();
  });

  test(`Composer: send-later clock (${tag}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme, "demo-atlas-checkout");
    const box = page.locator(".agent-chat-compose textarea").first();
    await box.click();
    await box.fill("Vérifie le panier");
    const more = page.locator(".agent-chat-more-tools:visible");
    if (await more.count()) await more.first().click();
    const scope = (await more.count()) ? ".agent-chat-tools-layer" : ".agent-chat-actions";
    const later = page.getByRole("button", { name: "Mettre en file d'attente pour plus tard" });
    await expect(later).toBeVisible();
    // The tool sheet slides in on a phone: measure once the animation is done.
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().iterations === Infinity));
    // The clock, not the three dots reserved for « Plus d'options ».
    await expect(later.locator("svg circle")).toHaveCount(1);
    await expect(later).toBeVisible();
    // The tool sheet backdrop covers the whole screen by design: it does not count as an overlapping control.
    expect(await auditUi(page, { scope, ignore: [".agent-chat-tools-backdrop"] })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/barre-${tag}-${theme}.png`, animations: "disabled" });
  });
}
