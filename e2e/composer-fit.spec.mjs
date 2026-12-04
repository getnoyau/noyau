// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Composer action row: no element may pass under the Envoyer button or leave the frame, at any width.
const WIDTHS = [320, 375, 390, 768, 820, 1024, 1440];
const THREADS = ["comfort", "wide", "full"];

async function setup(page, { width, thread = "comfort", status = "idle" }) {
  await page.setViewportSize({ width, height: 860 });
  await page.addInitScript(({ status }) => {
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = status;
    window.fixtureAssistant = "claude";
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Corrige le menu", at: 1700000000000 },
      { direction: "out", kind: "reply", text: "Menu corrigé, build vert.\n\nVeux-tu que je lance les tests e2e ?", at: 1700000001000 },
    ];
    window.fixtureNextPrompt = [{ suggestion: "Lance les tests e2e puis pousse la branche sur origin, et prépare le compte rendu.", source: "ai" }];
    window.fixtureEngine = { models: [{ id: "opus", label: "Claude Opus 5.5 (contexte 1M)", efforts: ["low", "medium", "high"], defaultEffort: "high" }], defaults: { label: "Claude Opus 5.5 (contexte 1M)", modelId: "opus", effort: "high" }, current: { model: "opus", effort: "high", label: "Claude Opus 5.5 (contexte 1M) · effort élevé", accountId: null } };
  }, { status });
  await page.goto("/e2e/agent-conversation-themed.html");
  await page.evaluate((thread) => { document.documentElement.dataset.threadWidth = thread; }, thread);
  await expect(page.locator(".agent-chat-send, .agent-chat-stop-round").first()).toBeVisible();
  await waitForAnimations(page);
}

// Returns the visible row elements that overlap Envoyer or overflow the composer.
async function collisions(page) {
  return page.evaluate(() => {
    const row = document.querySelector(".agent-chat-actions");
    const form = row.closest("form") || row.parentElement;
    const send = row.querySelector(".agent-chat-send").getBoundingClientRect();
    const frame = form.getBoundingClientRect();
    const out = [];
    for (const el of row.querySelectorAll("*")) {
      if (el.closest(".agent-chat-send") || el.closest(".agent-chat-tools-panel.open")) continue;
      const style = getComputedStyle(el);
      if (style.display === "contents" || style.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // Really visible part (a label truncated by its parent counts only for its displayed part).
      let left = r.left, right = r.right;
      for (let p = el.parentElement; p && p !== row.parentElement; p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (ps.overflowX !== "visible") { const pr = p.getBoundingClientRect(); left = Math.max(left, pr.left); right = Math.min(right, pr.right); }
      }
      if (right - left < 1) continue;
      const name = `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(" ")[0]} « ${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)} »`;
      if (right > send.left + 0.5 && left < send.right - 0.5 && r.bottom > send.top && r.top < send.bottom) out.push(`sous Envoyer : ${name}`);
      if (right > frame.right + 0.5 || left < frame.left - 0.5) out.push(`hors cadre : ${name}`);
    }
    return [...new Set(out)];
  });
}

for (const width of [390, 768]) test(`commandes visibles du compositeur accessibles au doigt à ${width}px`, async ({ page }) => {
  await setup(page, { width });
  const controls = page.locator('.agent-chat-actions .agent-chat-tool:visible, .agent-chat-actions .agent-chat-attach:visible, .agent-chat-actions .permission-chip:visible, .agent-chat-actions .agent-chat-send:visible');
  expect(await controls.count()).toBeGreaterThan(0);
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(40);
    expect(box.height).toBeGreaterThanOrEqual(40);
  }
});

for (const width of WIDTHS) {
  for (const thread of width >= 768 ? THREADS : ["comfort"]) {
    test(`nothing under Envoyer or outside the frame at ${width}px (thread ${thread})`, async ({ page }) => {
      await setup(page, { width, thread });
      await expect(page.getByLabel("Message à l’agent")).toHaveAttribute("placeholder", /Lance les tests/, { timeout: 8000 });
      expect(await collisions(page)).toEqual([]);
      if (width === 390 || width === 1024 || width === 1440) await page.locator(".agent-chat-bottom").screenshot({ path: shotPath(`compositeur-${width}-${thread}-suggestion.png`) });
      // With a draft (extra « Mettre en file » button) and in steering mode.
      await page.getByLabel("Message à l’agent").fill("Un message en cours d'écriture");
      expect(await collisions(page)).toEqual([]);
      if (width === 390 || width === 1024 || width === 1440) await page.locator(".agent-chat-bottom").screenshot({ path: shotPath(`compositeur-${width}-${thread}-brouillon.png`) });
    });
  }
}

test("working agent, non-empty queue: row intact", async ({ page }) => {
  for (const width of [375, 820, 1024]) {
    await setup(page, { width, status: "working" });
    const field = page.getByLabel("Message à l’agent");
    await field.fill("Premier message en file");
    await field.press("Enter");
    await field.fill("Deuxième message");
    expect(await collisions(page), `largeur ${width}`).toEqual([]);
  }
});

test("the composer fills the full width of the thread column", async ({ page }) => {
  for (const [width, thread] of [[1440, "comfort"], [1440, "wide"], [1440, "full"], [1024, "comfort"], [390, "comfort"]]) {
    await setup(page, { width, thread });
    const gap = await page.evaluate(() => {
      const feed = document.querySelector(".agent-chat-feed");
      const cs = getComputedStyle(feed); const f = feed.getBoundingClientRect();
      const column = { left: f.left + parseFloat(cs.paddingLeft), right: f.right - parseFloat(cs.paddingRight) };
      const c = document.querySelector(".agent-chat-compose").getBoundingClientRect();
      return { left: Math.round(c.left - column.left), right: Math.round(column.right - c.right) };
    });
    expect(Math.abs(gap.left), `${width} ${thread} gauche`).toBeLessThanOrEqual(2);
    expect(Math.abs(gap.right), `${width} ${thread} droite`).toBeLessThanOrEqual(24);
  }
});

test("narrow desktop: folded tools open in « Plus d'outils »", async ({ page }) => {
  await setup(page, { width: 1024 });
  await page.getByLabel("Message à l’agent").fill("Brouillon");
  const more = page.getByRole("button", { name: "Plus d’outils" });
  await expect(more).toBeVisible();
  await more.click();
  const sheet = page.getByRole("dialog", { name: "Outils du message" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Confier à un nouvel agent" })).toBeVisible();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("compositeur-1024-plus-outils.png") });
  await sheet.getByRole("button", { name: "Plan d'abord" }).click();
  await expect(sheet).toHaveCount(0);
  await more.click();
  await expect(page.getByRole("dialog", { name: "Outils du message" }).getByRole("button", { name: "Plan d'abord" })).toHaveAttribute("aria-pressed", "true");
});

test("enough width: all tools stay inline", async ({ page }) => {
  // Every tool pinned to the bar; « Plus d’outils » stays as the entry to the full sheet.
  await page.addInitScript(() => localStorage.setItem("noyau:composer-tools-v2", JSON.stringify(Object.fromEntries(["dictate", "attach", "engine", "permissions", "task", "note", "mention", "pr", "stash", "markdown", "later", "plan", "delegate"].map((key) => [key, true])))));
  await setup(page, { width: 1440, thread: "full" });
  await page.getByLabel("Message à l’agent").fill("Brouillon");
  const row = page.locator(".agent-chat-actions");
  await expect(row).not.toHaveClass(/compact/);
  for (const name of ["Mettre en file d'attente pour plus tard", "Plan d'abord", "Confier à un nouvel agent"]) await expect(row.getByRole("button", { name })).toBeVisible();
  expect(await collisions(page)).toEqual([]);
});
