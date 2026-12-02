// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, chromium, webkit } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { IGNORE, SCREENS, openScreen, phoneContext } from "./ergo-screens.mjs";

// Passe d'ergonomie téléphone : chaque écran de la démo, Chromium et WebKit, sombre et clair, FR (390) et EN (430).
// Zéro alerte de ui-audit (cibles 40 px, contraste, cartes orphelines, débordements…) et aucune erreur de page.
const RUNS = [
  ...["chromium", "webkit"].flatMap((engine) => ["noyau", "light"].map((theme) => ({ engine, theme, width: 390, lang: "fr", data: "1" }))),
  { engine: "chromium", theme: "light", width: 430, lang: "en", data: "1" },
  { engine: "webkit", theme: "noyau", width: 430, lang: "en", data: "heavy" },
  { engine: "chromium", theme: "light", width: 390, lang: "fr", data: "empty" },
];

for (const run of RUNS) test(`téléphone ${run.engine} ${run.width} px ${run.theme} ${run.lang} démo ${run.data}`, async ({ baseURL }) => {
  test.setTimeout(300000);
  const browser = await (run.engine === "webkit" ? webkit : chromium).launch();
  try {
    const context = await phoneContext(browser, run);
    const report = [];
    for (const screen of SCREENS) {
      if ((screen.login && run.data !== "1") || (screen.needsData && run.data === "empty")) continue;
      const page = await context.newPage();
      const errors = await openScreen(page, baseURL, screen, run.data);
      const issues = await auditUi(page, { touchMin: 40, ignore: IGNORE });
      for (const issue of [...issues, ...errors]) report.push(`${screen.name} : ${issue}`);
      await page.close();
    }
    expect(report).toEqual([]);
  } finally { await browser.close(); }
});
