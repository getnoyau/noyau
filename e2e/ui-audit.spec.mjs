// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// L'audit d'ergonomie repère bien les défauts qu'on lui reproche de laisser passer.
test("l'audit signale bouton brut, rangée inégale, texte qui déborde, chargement brut et cartes inégales", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.setContent(`<style>body{font-family:Inter,sans-serif;background:#111;color:#eee} .s{background:#222;color:#eee;border:1px solid #444;border-radius:8px;font:inherit}</style>
    <div id="raw"><button>Save</button></div>
    <div id="row" style="display:flex;gap:8px;align-items:flex-start"><button class="s" style="height:28px">Un</button><button class="s" style="height:40px">Deux</button></div>
    <div id="clip" style="width:80px;white-space:nowrap">891k restants dans le contexte</div>
    <div id="tight" style="border:1px solid #444;border-radius:8px;padding:0 10px 20px;width:200px">Réseau local uniquement</div>
    <p id="load">Chargement…</p>
    <div id="cards" style="display:grid;grid-template-columns:1fr 1fr;align-items:start;gap:8px"><article class="card" style="height:80px">A</article><article class="card" style="height:120px">B</article></div>
    <details id="shut" style="width:300px"><summary>Plugin</summary><div style="display:flex;gap:8px;align-items:flex-start"><button class="s" style="height:20px">Caché</button><button class="s" style="height:40px">Masqué</button></div></details>
    <div id="ok" style="display:flex;gap:8px;align-items:center"><button class="s" style="height:32px">Annuler</button><button class="s" style="height:32px">Valider</button></div>`);
  const issues = await auditUi(page);
  const has = (kind, text) => issues.some((line) => line.startsWith(kind) && line.includes(text));
  expect(has("sans style", "Save"), issues.join("\n")).toBe(true);
  expect(has("hauteurs inégales dans une rangée", "Deux"), issues.join("\n")).toBe(true);
  expect(has("texte qui déborde", "891k"), issues.join("\n")).toBe(true);
  expect(has("chargement en texte brut", "Chargement"), issues.join("\n")).toBe(true);
  expect(has("cartes de hauteurs inégales", "article.card"), issues.join("\n")).toBe(true);
  expect(has("contenu collé au bord du cadre", "Réseau local"), issues.join("\n")).toBe(true);
  expect(issues.some((line) => /Annuler|Valider/.test(line)), issues.join("\n")).toBe(false);
  expect(issues.some((line) => /Caché|Masqué/.test(line)), issues.join("\n")).toBe(false);
});
