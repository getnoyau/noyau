// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { PHONE } from "./helpers/devices.mjs";

async function openDemo(page, theme) {
  await seedDemo(page, { theme });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-identity").waitFor();
}

async function openTools(page) {
  await page.addInitScript(() => {
    const now = Date.now();
    localStorage.setItem("noyau:lang", "fr");
    window.fixtureStatus = "working";
    window.fixtureMessages = [
      { direction: "in", kind: "founder", text: "Passe les routes /orders en v2.", at: now - 120000 },
      { direction: "out", kind: "reply", final: false, text: "Je crée les routes v2, puis je lance les tests.", at: now - 100000 },
    ];
    window.fixtureExtra = { tools: [
      { id: "e1", kind: "edit", name: "Edit", title: "orders.js", status: "ok", at: now - 90000, endedAt: now - 89000, hasDiff: true, changes: [{ path: "/w/api/orders.js", added: 96, removed: 30 }] },
      { id: "e2", kind: "write", name: "Write", title: "orders-v2.js", status: "ok", at: now - 80000, endedAt: now - 79000, hasDiff: true, changes: [{ path: "/w/api/orders-v2.js", added: 32, removed: 11 }] },
      { id: "c1", kind: "command", name: "Bash", title: "npm test -- api/orders", status: "running", at: now - 41000, hasDiff: false },
    ] };
  });
  await page.goto("/e2e/agent-conversation-themed.html");
  await page.locator(".tool-group").waitFor();
}

test.describe("phone", () => {
  test.use({ serviceWorkers: "block", ...PHONE });
  for (const theme of ["noyau", "light"]) {
    test(`compact header and composer with round stop (${theme})`, async ({ page }) => {
      await openDemo(page, theme);
      const toolbar = page.locator(".terminal-toolbar");
      await expect(toolbar.locator(".ny-m-thead-meta")).toBeVisible();
      await expect(toolbar.locator(".ny-m-thead-state")).toContainText("Travaille");
      const engineLogo = toolbar.locator(".ny-m-thead-engine > svg, .ny-m-thead-engine-badge > svg");
      await expect(engineLogo).toBeVisible();
      expect((await engineLogo.boundingBox()).width).toBeGreaterThanOrEqual(13);
      const switcherDots = page.locator(".terminal-agent-switcher button .agent-state-dot");
      for (let i = 0; i < await switcherDots.count(); i++) {
        const box = await switcherDots.nth(i).boundingBox();
        if (box) {
          expect(box.width).toBeGreaterThanOrEqual(4.5);
          expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(0.5);
        }
      }
      await expect(page.getByRole("button", { name: "Arrêter la réponse" }).first()).toBeVisible();
      await expect(page.locator(".agent-chat-send")).toBeHidden();
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`mobile-conversation-${theme}.png`) });
      expect(await auditUi(page, { scope: ".terminal-toolbar", touchMin: 40 })).toEqual([]);
      expect(await auditUi(page, { scope: ".agent-chat-compose", touchMin: 40 })).toEqual([]);
    });
  }

  for (const theme of ["noyau", "light"]) {
    test(`engine and model sheet (${theme})`, async ({ page }) => {
      await openDemo(page, theme);
      await page.getByLabel("Message à l’agent").click();
      await page.locator(".agent-chat-actions .engine-chip").click();
      const sheet = page.getByRole("dialog", { name: "Moteur et modèle" });
      await expect(sheet).toBeVisible();
      const cards = sheet.getByRole("radiogroup", { name: "Moteur" }).getByRole("radio");
      expect(await cards.count()).toBeGreaterThan(1);
      await expect(cards.first()).toHaveAttribute("aria-checked", "true");
      const efforts = sheet.getByRole("radiogroup", { name: "Effort de réflexion" }).getByRole("radio");
      await efforts.last().click();
      await expect(efforts.last()).toHaveAttribute("aria-checked", "true");
      // Live /model switch is allowed even while Claude is working.
      await expect(sheet.getByRole("button", { name: /^Utiliser / })).toBeEnabled();
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`mobile-engine-sheet-${theme}.png`) });
      expect(await auditUi(page, { scope: ".engine-sheet", touchMin: 40 })).toEqual([]);
      await cards.nth(1).click();
      await expect(sheet.getByRole("button", { name: /^Basculer vers / })).toBeVisible();
      await expect(sheet.locator(".engine-models")).toHaveCount(0);
    });
  }

  test("tool card shows totals and a live clock", async ({ page }) => {
    await openTools(page);
    const group = page.locator(".tool-group");
    await expect(group).toHaveClass(/is-running/);
    await expect(group.locator(".tool-group-delta")).toHaveText(/\+128\s*−41/);
    await expect(group.locator(".tool-group-clock")).toHaveText(/^00:4\d$/);
    await expect(group.locator(".tool-group-chevron")).toBeVisible();
    await page.screenshot({ path: shotPath(`mobile-conversation-tools.png`) });
    expect(await auditUi(page, { scope: ".tool-group", touchMin: 40 })).toEqual([]);
  });
});

test.describe("phone composer sheet", () => {
  test.use({ serviceWorkers: "block", ...PHONE });
  for (const theme of ["noyau", "light"]) {
    test(`plus sheet: main tiles, grouped list, steer/queue line (${theme})`, async ({ page }) => {
      await openDemo(page, theme);
      // A draft makes the "Mettre de côté" row appear.
      await page.locator(".agent-chat-compose textarea").fill("Relire la PR");
      await page.getByRole("button", { name: "Plus d’outils" }).click();
      const sheet = page.getByRole("dialog", { name: "Outils du message" });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator(".ny-cs-top > *")).toHaveCount(3);
      await expect(sheet.locator(".ny-cs-top")).toContainText("Fichier");
      // The old 4-column grid of identical tiles is gone.
      await expect(sheet.locator(":scope > .agent-chat-tool")).toHaveCount(0);
      for (const name of ["Taguer une tâche", "Plan d'abord", "Aperçu Markdown", "Confier à un nouvel agent", "Mettre de côté"]) {
        const row = sheet.getByRole("button", { name, exact: true });
        await expect(row).toBeVisible();
        const box = await row.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(43.5);
        expect(box.height).toBeLessThanOrEqual(56);
      }
      const seg = sheet.getByRole("radiogroup", { name: "Pendant que l'agent travaille" });
      await expect(seg).toBeVisible();
      expect((await seg.boundingBox()).height).toBeLessThanOrEqual(52);
      // The chosen mode stands out from the track in both themes.
      const [chosen, other] = await seg.evaluate((el) => [...el.querySelectorAll("button")].sort((a) => (a.classList.contains("on") ? -1 : 1)).map((b) => getComputedStyle(b).backgroundColor));
      expect(chosen).not.toBe(other);
      expect(chosen).not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
      await expect(sheet.getByRole("button", { name: "Configurer la barre d'outils" })).toBeVisible();
      const panel = await sheet.boundingBox();
      expect(panel.height).toBeLessThanOrEqual(844 * 0.7 + 1);
      expect(await sheet.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toMatch(/rgba\(.*, 0(\.\d+)?\)$/);
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`composer-sheet-${theme}.png`) });
      expect(await auditUi(page, { scope: ".ny-cs-panel", touchMin: 36 })).toEqual([]);
      await sheet.getByRole("button", { name: "Plan d'abord", exact: true }).click();
      await page.getByRole("button", { name: "Plus d’outils" }).click();
      await expect(page.getByRole("dialog", { name: "Outils du message" }).getByRole("button", { name: "Plan d'abord", exact: true })).toHaveAttribute("aria-pressed", "true");
    });
  }
});

test.describe("phone header logo", () => {
  test.use({ serviceWorkers: "block", locale: "fr-FR", ...PHONE });
  const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#1d2a52"/><circle cx="32" cy="32" r="14" fill="#b8ff5e"/></svg>';
  for (const theme of ["noyau", "light"]) {
    test(`project logo leads, engine stays small (${theme})`, async ({ page }) => {
      const profile = { id: "owner", name: "Test", theme, primary: true, hasPassword: true };
      const agent = { id: "noyau-agent-atlas", agentId: "noyau-agent-atlas", name: "Atlas", assistant: "claude", managed: true, canEdit: true, profileId: "owner", cwd: "/atlas", projectId: "atlas", agentStatus: { state: "available", label: "Disponible" } };
      let logoHits = 0;
      await page.addInitScript((t) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", t); }, theme);
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/api/projects/atlas/logo") { logoHits += 1; return route.fulfill({ status: 200, contentType: "image/svg+xml", body: logo }); }
        let body = {};
        if (path === "/api/auth/session") body = { authenticated: true, profile };
        else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
        else if (path === "/api/sessions") body = { sessions: [agent], quotas: {}, assistants: {} };
        else if (path === "/api/projects") body = { projects: [{ id: "atlas", name: "Atlas", canEdit: true, logoUrl: "/api/projects/atlas/logo" }] };
        else if (path === "/api/todos") body = { todos: [] };
        else if (path.endsWith("/conversation")) body = { available: true, messages: [{ direction: "in", text: "Bonjour", at: "2026-01-01T10:00:00Z" }] };
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      });
      await page.goto("/?session=noyau-agent-atlas");
      const head = page.locator(".terminal-toolbar .ny-m-thead-logo");
      await expect(head).toBeVisible();
      const img = head.locator(".agent-icon.project-logo img");
      await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
      expect(logoHits).toBeGreaterThan(0);
      // Logo fills its slot without the white frame; the engine is a small corner badge, shown once.
      const frame = await head.locator(".agent-icon").evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const i = el.querySelector("img").getBoundingClientRect(); return { bg: cs.backgroundColor, border: cs.borderTopWidth, w: r.width, iw: i.width, ih: i.height }; });
      expect(frame.bg).toBe("rgba(0, 0, 0, 0)");
      expect(frame.border).toBe("0px");
      expect(frame.iw).toBe(frame.w); expect(frame.ih).toBe(frame.w);
      const badge = head.locator(".ny-m-thead-engine-badge");
      await expect(badge).toBeVisible();
      expect((await badge.boundingBox()).width).toBeLessThan(frame.w);
      await expect(page.locator(".terminal-identity .ny-m-thead-engine")).toHaveCount(0);
      await waitForAnimations(page);
      await page.screenshot({ path: shotPath(`mobile-header-logo-${theme}.png`) });
      expect(await auditUi(page, { scope: ".terminal-toolbar", touchMin: 40 })).toEqual([]);
    });
  }
});

test("desktop keeps the classic tool row and composer", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTools(page);
  await expect(page.locator(".tool-group-delta")).toBeHidden();
  await expect(page.locator(".tool-group-clock")).toBeHidden();
  await expect(page.locator(".agent-chat-stop-round")).toHaveCount(0);
  await expect(page.locator(".agent-chat-progress-terminal span")).toBeHidden();
});

for (const width of [390, 1280]) {
  test(`working Codex can apply reasoning without restarting at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureAssistant = "codex";
      window.fixtureEngine = {
        models: [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", efforts: ["medium", "high"], defaultEffort: "medium" }],
        current: { model: "gpt-6.2-sol", effort: "medium" },
        defaults: { modelId: "gpt-6.2-sol" },
      };
    });
    await page.goto("/e2e/agent-conversation.html");
    await page.locator(".agent-chat-actions .engine-chip").click();
    const sheet = page.getByRole("dialog", { name: "Modèle et effort" });
    await sheet.getByRole("radiogroup", { name: "Effort de réflexion" }).getByRole("radio").last().click();
    const apply = sheet.getByRole("button", { name: /^(Utiliser|Appliquer)/ });
    await expect(apply).toBeEnabled();
    await expect(apply).not.toContainText("redémarrer");
    await apply.click();
    await expect.poll(() => page.evaluate(() => window.engineApplied)).toEqual({ model: "gpt-6.2-sol", effort: "high" });

    await seedDemo(page, { theme: "noyau" });
    await page.goto("/?demo=1&session=demo-helix-api");
    if (width === 390) await page.getByLabel("Message à l’agent").click();
    await page.locator(".agent-chat-actions .engine-chip").click();
    await expect(page.locator(".engine-sheet")).toBeVisible();
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`codex-live-effort-${width}.png`) });
    expect(await auditUi(page, { scope: ".engine-sheet" })).toEqual([]);
  });
}

for (const engine of ["claude", "codex", "antigravity"]) {
  test(`the ${engine} model list scrolls to the last row without clipping it on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.addInitScript((assistant) => {
      localStorage.setItem("noyau:lang", "fr");
      window.fixtureAssistant = assistant;
      window.fixtureEngine = {
        models: Array.from({ length: 14 }, (_, index) => ({ id: `model-${index}`, label: `Model ${index}`, note: "A model description long enough to wrap on a narrow phone.", efforts: ["medium"] })),
        current: { model: "model-0", effort: "medium" },
      };
    }, engine);
    await page.goto("/e2e/agent-conversation.html");
    await page.locator(".engine-chip").click();
    const list = page.locator(".engine-models");
    await expect(list.getByRole("button", { name: /Model 13/ })).toBeAttached();
    expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
    await list.hover();
    await page.mouse.wheel(0, 1800);
    await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    const last = list.getByRole("button", { name: /Model 13/ });
    await last.click();
    await expect(last).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Utiliser Model 13" })).toBeEnabled();
  });
}
