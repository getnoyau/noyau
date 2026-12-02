// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// Libellés relevés pendant la recette, sur un vrai serveur isolé : micro sans voix, stockage des tâches, compte de notes.
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", files: { "features.json": JSON.stringify({ setup: { completed: true } }) } }); });
test.afterAll(async () => { await noyau?.stop(); });

const COMBOS = [[1280, "noyau", "fr"], [1280, "light", "en"], [390, "noyau", "fr"], [390, "light", "en"]];
async function openView(browser, width, theme, lang, view = "") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 860 }, hasTouch: width < 760 });
  await noyau.login(context);
  await context.addInitScript((value) => localStorage.setItem("noyau:lang", value), lang);
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // le thème du profil prime sur ?theme=
  const page = await context.newPage();
  await page.goto(`${noyau.url}/${view ? `?view=${view}` : ""}`);
  return { context, page };
}

for (const [width, theme, lang] of COMBOS) test(`accueil, tâches et notes : libellés justes (${width}px, ${theme}, ${lang})`, async ({ browser }) => {
  const en = lang === "en";
  let { context, page } = await openView(browser, width, theme, lang);
  // Sans moteurs vocaux : « voix », pas « moteurs » (confondus avec Claude, Codex…).
  const voice = page.locator(".system-voice");
  await expect(voice).toContainText(en ? "Voice not installed" : "Voix non installée", { timeout: 30_000 });
  await expect(voice).not.toContainText(/Moteurs absents|Engines missing/);
  await expect.poll(() => auditUi(page, { scope: ".system-voice" }), { timeout: 15_000 }).toEqual([]);
  await page.goto(`${noyau.url}/?view=todos`);
  const hero = page.locator(".todos-hero");
  await expect(hero).toContainText(en ? "Markdown · local file" : "Markdown · fichier local", { timeout: 30_000 });
  // Thème clair : --ny-surface-active vaut par hasard le gris du navigateur (239), pas un bouton sans style.
  expect(await auditUi(page, { scope: ".todos-hero", ignore: theme === "light" ? [".todo-view-switcher button.active"] : [] })).toEqual([]);
  await page.goto(`${noyau.url}/?view=notes`);
  const title = page.locator(".nyn-list-title");
  await expect(title).toContainText(en ? "0 notes" : "0 note", { timeout: 30_000 });
  await expect(title).not.toContainText("(s)");
  await expect(page.locator(".nyn-empty")).toContainText(en ? "No notes here yet" : "Aucune note ici", { timeout: 15_000 });
  expect(await auditUi(page, { scope: ".nyn-list-title" })).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await page.screenshot({ path: `.data/e2e-results/recette-notes-${width}-${theme}-${lang}.png` });
  await context.close();
});
