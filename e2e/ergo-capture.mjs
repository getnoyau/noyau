// SPDX-License-Identifier: AGPL-3.0-only
// Passe d'ergonomie téléphone (lecture seule) : chaque écran en démo, captures + auditUi.
// node e2e/ergo-capture.mjs <dossier> ; serveur vite déjà lancé sur PW_PORT. Filtres : ENGINES, WIDTHS, THEMES, LANGS, DATA (1, heavy, empty), ONLY (regex d'écran).
import { chromium, webkit } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { auditUi } from "./ui-audit.mjs";
import { IGNORE, SCREENS, openScreen, phoneContext } from "./ergo-screens.mjs";

const OUT = path.resolve(process.argv[2] || "ergo-shots");
const BASE = `http://127.0.0.1:${process.env.PW_PORT || 4318}`;
const list = (name, fallback) => (process.env[name] || fallback).split(",").filter(Boolean);
const ENGINES = list("ENGINES", "chromium,webkit");
const WIDTHS = list("WIDTHS", "390,430").map(Number);
const THEMES = list("THEMES", "noyau,light");
const LANGS = list("LANGS", "fr,en");
const DATAS = list("DATA", "1,heavy,empty");
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
await fs.mkdir(OUT, { recursive: true });

const findings = [];
let count = 0;
for (const engineName of ENGINES) {
  const browser = await (engineName === "webkit" ? webkit : chromium).launch();
  for (const data of DATAS) for (const width of WIDTHS) for (const theme of THEMES) for (const lang of LANGS) {
    const context = await phoneContext(browser, { engine: engineName, width, theme, lang, data });
    for (const screen of SCREENS) {
      if (ONLY && !ONLY.test(screen.name)) continue;
      if ((screen.login && data !== "1") || (screen.needsData && data === "empty")) continue;
      const page = await context.newPage();
      const errors = await openScreen(page, BASE, screen, data);
      const file = `${screen.name}-${data}-${width}-${engineName}-${theme === "light" ? "clair" : "sombre"}-${lang}.png`;
      await page.screenshot({ path: path.join(OUT, file) }).catch(() => {});
      const issues = await auditUi(page, { touchMin: 40, ignore: IGNORE }).catch((error) => [`audit : ${error.message.slice(0, 120)}`]);
      for (const issue of [...issues, ...errors]) findings.push({ screen: screen.name, data, width, engine: engineName, theme, lang, issue, file });
      count += 1;
      await page.close();
    }
    await context.close();
    console.log(`${engineName} ${data} ${width} ${theme} ${lang} : ${findings.length} constats`);
  }
  await browser.close();
}
await fs.writeFile(path.join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
console.log(`${findings.length} constats, ${count} captures dans ${OUT}`);
