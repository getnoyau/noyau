// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Labels found during acceptance testing, on a real isolated server: mic without voice, task storage, note count.
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", files: { "features.json": JSON.stringify({ setup: { completed: true } }) } }); });
test.afterAll(async () => { await noyau?.stop(); });

const COMBOS = [[1280, "noyau", "fr"], [1280, "light", "en"], [390, "noyau", "fr"], [390, "light", "en"]];
async function openView(browser, width, theme, lang, view = "") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 860 }, hasTouch: width < 760 });
  await noyau.login(context);
  await seedStorage(context, { lang });
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme }); // the profile theme overrides ?theme=
  const page = await context.newPage();
  await page.goto(`${noyau.url}/${view ? `?view=${view}` : ""}`);
  return { context, page };
}

for (const [width, theme, lang] of COMBOS) test(`home, tasks and notes: correct labels (${width}px, ${theme}, ${lang})`, async ({ browser }) => {
  const en = lang === "en";
  let { context, page } = await openView(browser, width, theme, lang);
  // Without voice engines: "voix", not "moteurs" (confused with Claude, Codex...).
  const voice = page.locator(".system-voice");
  await expect(voice).toContainText(en ? "Voice not installed" : "Voix non installée", { timeout: 30_000 });
  await expect(voice).not.toContainText(/Moteurs absents|Engines missing/);
  await expect.poll(() => auditUi(page, { scope: ".system-voice" }), { timeout: 15_000 }).toEqual([]);
  await page.goto(`${noyau.url}/?view=todos`);
  const hero = page.locator(".todos-hero");
  await expect(hero).toContainText(en ? "Markdown · local file" : "Markdown · fichier local", { timeout: 30_000 });
  // Light theme: --ny-surface-active happens to equal the browser grey (239), not an unstyled button.
  expect(await auditUi(page, { scope: ".todos-hero", ignore: theme === "light" ? [".todo-view-switcher button.active"] : [] })).toEqual([]);
  await page.goto(`${noyau.url}/?view=notes`);
  const title = page.locator(".nyn-list-title");
  await expect(title).toContainText(en ? "0 notes" : "0 note", { timeout: 30_000 });
  await expect(title).not.toContainText("(s)");
  await expect(page.locator(".nyn-empty")).toContainText(en ? "No notes here yet" : "Aucune note ici", { timeout: 15_000 });
  expect(await auditUi(page, { scope: ".nyn-list-title" })).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await page.screenshot({ path: shotPath(`recette-notes-${width}-${theme}-${lang}.png`) });
  await context.close();
});
