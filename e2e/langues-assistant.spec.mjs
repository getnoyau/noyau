// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { auditUi } from "./ui-audit.mjs";

// Assistant d'installation au téléphone, étape par étape : seules les alertes absentes en français échouent.
// LANG_AUDIT=de,es choisit les langues ; LANG_AUDIT_SHOTS=<dossier> garde une capture par étape.
const SHOTS = process.env.LANG_AUDIT_SHOTS || "";
const LANGS = (process.env.LANG_AUDIT || "de").split(",");
const shape = (line) => line.replace(/«[^»]*»/g, "«»").replace(/\(.*?\)/g, "").trim();

async function walk(browser, lang, theme) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: lang });
  const page = await context.newPage();
  await page.addInitScript((lang) => localStorage.setItem("noyau:lang", lang), lang);
  await page.goto(`/e2e/setup-guide.html?theme=${theme}`);
  await page.locator(".setup-footer").waitFor({ timeout: 60000 });
  const report = [];
  for (let step = 0; step < 8; step++) {
    // Pointeur écarté : le bouton suivant tombe parfois sous le dernier appui et resterait survolé.
    await page.mouse.move(1, 1);
    await page.waitForTimeout(300);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/assistant-${lang}-390-${theme === "light" ? "clair" : "sombre"}-${step}.png`, fullPage: true });
    }
    report.push(...(await auditUi(page, { touchMin: 40 })).map((line) => `étape ${step} · ${line}`));
    const next = page.locator(".setup-next");
    if (!(await next.isVisible())) break;
    const later = page.locator(".setup-later");
    // Le projet reste pour plus tard, comme dans e2e/setup-guide.spec.mjs.
    if (await later.isVisible() && step === 4) await later.click();
    else await next.click();
  }
  await context.close();
  return report;
}

for (const lang of LANGS) {
  for (const theme of ["noyau", "light"]) {
    test(`assistant ${lang} 390 px ${theme} : rien ne casse de plus qu'en français`, async ({ browser }) => {
      test.setTimeout(240000);
      const french = (await walk(browser, "fr", theme)).map(shape);
      const extra = (await walk(browser, lang, theme)).filter((line) => {
        const index = french.indexOf(shape(line));
        if (index < 0) return true;
        french.splice(index, 1);
        return false;
      });
      expect(extra).toEqual([]);
    });
  }
}
