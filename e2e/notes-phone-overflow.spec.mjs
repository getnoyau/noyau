// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Vue Notes au téléphone (375 px, mode démo, CSS réelle de l'app) : aucun écran ne doit déborder à droite.
// NOTES_SHOTS=<dossier> enregistre aussi une capture par écran ; NOTES_SHOTS_TAG, NOTES_SHOTS_THEMES, NOTES_SHOTS_WIDTHS.
const SHOTS = process.env.NOTES_SHOTS || "";
const TAG = process.env.NOTES_SHOTS_TAG || "apres";
const THEMES = SHOTS ? (process.env.NOTES_SHOTS_THEMES || "noyau,light").split(",") : ["noyau"];
const WIDTHS = SHOTS ? (process.env.NOTES_SHOTS_WIDTHS || "375,390").split(",").map(Number) : [375];
const FILE = "/api/notes/files";
const RISKY = [
  "## Cas à risque",
  "",
  "| Projet | Responsable | Échéance | Statut détaillé | Budget prévu | Commentaire long |",
  "| --- | --- | --- | --- | --- | --- |",
  "| Atlas | Alex | 12/12/2026 | En cours de relecture | 12 000 € | À valider avec Sam avant la démo |",
  "| Orbit | Léa | 20/01/2027 | Bloqué | 4 500 € | Attente des maquettes définitives |",
  "",
  "```js",
  "const configuration = { serveur: \"https://atlas.example.org/api/v2/projets\", delai: 30000, nouvellesTentatives: 5, journal: true };",
  "```",
  "",
  "Lien brut : https://atlas.example.org/un/chemin/tres/long/sans/aucun/espace/pour/voir/si/la/ligne/se/coupe/correctement/a-la-fin",
  "",
  "Mot collé : Anticonstitutionnellementanticonstitutionnellementanticonstitutionnellement",
  "",
  `![Maquette large](${FILE}/${"a".repeat(32)}/maquette-large.png)`,
  "",
  `[Devis Orbit avec un nom de fichier vraiment très long.pdf](${FILE}/${"b".repeat(32)}/Devis%20Orbit%20avec%20un%20nom%20de%20fichier%20vraiment%20tr%C3%A8s%20long.pdf)`,
].join("\n");
const WIDE_IMAGE = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="500"><rect width="1600" height="500" fill="#5b6b8c"/><text x="40" y="260" font-size="80" fill="#fff">Image de 1600 px</text></svg>`;

// Défilements horizontaux voulus : tableaux et blocs de code de l'aperçu, onglets de la liste, barre de mise en forme.
const SCROLLERS = ".nyn-markdown pre, .nyn-markdown table, .nyn-rich-doc .tableWrapper, .nyn-scopes, .nyn-toolbar";

// Éléments visibles qui sortent de l'écran ou font défiler à l'horizontale un conteneur qui ne devrait pas (dialogue trop large, barre coupée).
function overflow(allowed) {
  const width = window.innerWidth;
  const scrollWidth = document.scrollingElement.scrollWidth;
  const inAllowed = (element) => Boolean(element.closest(allowed));
  const hidden = (element) => { for (let node = element; node; node = node.parentElement) { const style = getComputedStyle(node); if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0 || node.inert || node.getAttribute?.("aria-hidden") === "true") return true; } return false; };
  const label = (element, box) => `${element.tagName.toLowerCase()}.${String(element.className?.baseVal ?? element.className).trim().replace(/\s+/g, ".")} [${Math.round(box.left)}→${Math.round(box.right)}] ${(element.textContent || "").trim().slice(0, 30)}`;
  const offenders = [];
  for (const element of document.querySelectorAll("body *")) {
    const box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > window.innerHeight * 4) continue;
    if (inAllowed(element) || /^(INPUT|TEXTAREA|SELECT|OPTION)$/.test(element.tagName)) continue;
    const style = getComputedStyle(element);
    const sideScroll = /(auto|scroll)/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1 && style.textOverflow !== "ellipsis";
    const outside = box.right > width + 0.5 || box.left < -0.5;
    if (!sideScroll && !outside) continue;
    if (outside && element.parentElement?.closest(allowed)) continue;
    if (hidden(element)) continue;
    offenders.push(`${sideScroll ? "défile " : ""}${label(element, box)}${sideScroll ? ` (${element.scrollWidth}/${element.clientWidth})` : ""}`);
  }
  return { width, scrollWidth, offenders: offenders.slice(0, 12) };
}

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`Notes au téléphone sans débordement horizontal · ${theme} · ${width} px`, async ({ page }) => {
      test.setTimeout(120_000);
      const failures = [];
      page.on("dialog", (dialog) => dialog.dismiss());
      await page.addInitScript((value) => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", value); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:lang", "fr"); }, theme);
      await page.setViewportSize({ width, height: 812 });
      await page.goto("/?view=notes");
      await expect(page.locator(".nyn-item").first()).toBeVisible();
      // Le mode démo répond lui-même aux appels /api/notes* : on sert l'image large et le PDF avant lui.
      await page.evaluate(([prefix, svg]) => {
        const original = window.fetch;
        window.fetch = (input, init) => {
          const url = String(input?.url ?? input);
          if (!url.includes(prefix)) return original(input, init);
          return Promise.resolve(url.endsWith(".pdf") ? new Response("%PDF-1.4", { headers: { "Content-Type": "application/pdf" } }) : new Response(svg, { headers: { "Content-Type": "image/svg+xml" } }));
        };
      }, [FILE, WIDE_IMAGE]);

      // Au téléphone, c'est la page qui défile dans l'éditeur (« page »), pas .nyn-editor-scroll.
      const scrollNode = (scroller) => page.locator(scroller === "page" ? "html" : scroller);
      const check = async (name, scroller) => {
        await page.waitForTimeout(250);
        const steps = scroller ? [0, 0.5, 1] : [0];
        for (const [index, step] of steps.entries()) {
          if (scroller) await scrollNode(scroller).evaluate((node, ratio) => { node.scrollTop = (node.scrollHeight - node.clientHeight) * ratio; }, step);
          const result = await page.evaluate(overflow, SCROLLERS);
          if (result.scrollWidth > result.width || result.offenders.length) failures.push(`${name}${scroller ? ` (${Math.round(step * 100)} %)` : ""} : scrollWidth ${result.scrollWidth} / ${result.width}\n    ${result.offenders.join("\n    ")}`);
          if (process.env.NOTES_OVERFLOW_LOG && failures.length) console.log(failures.at(-1));
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/notes-${name}${steps.length > 1 ? `-${index + 1}` : ""}-${theme}-${width}-${TAG}.png` });
        }
        if (scroller) await scrollNode(scroller).evaluate((node) => { node.scrollTop = 0; });
      };
      const back = () => page.getByRole("button", { name: "Retour aux notes" }).click();

      await check("liste");
      await page.locator(".nyn-scopes").evaluate((node) => { node.scrollLeft = node.scrollWidth; });
      await check("liste-onglets-fin");
      await page.locator(".nyn-scopes").evaluate((node) => { node.scrollLeft = 0; });

      await page.getByRole("button", { name: "Nouvelle note" }).first().click();
      await page.getByRole("textbox", { name: "Titre" }).fill("Cas à risque avec un titre assez long pour la barre");
      await page.locator(".nyn-details-toggle").click();
      await page.getByRole("textbox", { name: "Étiquettes" }).fill("lancement, revue-client, très-long-mot-d-étiquette");
      // Le cas à risque se colle en Markdown, puis se relit dans l'éditeur visuel.
      const menu = async (name) => { await page.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name }).click(); };
      await menu("Afficher le Markdown");
      await page.getByRole("textbox", { name: "Contenu" }).fill(RISKY);
      await check("editeur-markdown");
      await menu("Éditeur visuel");
      await expect(page.locator(".nyn-rich-doc table")).toBeVisible();
      await check("editeur", "page");
      await page.locator(".nyn-rich-doc h1, .nyn-rich-doc h2, .nyn-rich-doc p").first().click();
      await page.getByRole("button", { name: "Lier un fil, une tâche…" }).click();
      await check("lier-un-fil");
      await page.keyboard.press("Escape");
      // L'éditeur visuel est le rendu au téléphone : le tableau plus large que l'écran montre un fondu à droite.
      const wrapper = page.locator(".nyn-rich-doc .tableWrapper").first();
      await expect.poll(() => wrapper.evaluate((node) => getComputedStyle(node).getPropertyValue("--nyn-fr").trim())).toBe("40px");
      await page.evaluate(() => document.activeElement?.blur());
      // En fin de défilement, le pied « Modifiée … » suit la note et reste au-dessus de la barre du bas.
      await page.evaluate(() => { document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight; });
      const layout = await page.evaluate(() => ({ body: document.querySelector(".nyn-rich-doc").getBoundingClientRect().bottom, meta: document.querySelector(".nyn-meta").getBoundingClientRect().toJSON(), dock: document.querySelector(".ny-dock")?.getBoundingClientRect().top ?? innerHeight }));
      expect(layout.meta.top).toBeGreaterThanOrEqual(layout.body);
      expect(layout.meta.bottom).toBeLessThanOrEqual(layout.dock);
      await page.evaluate(() => { document.scrollingElement.scrollTop = 0; });

      const more = page.getByRole("button", { name: "Plus d'actions" });
      if (await more.count()) { await more.click(); await check("menu-actions"); await page.keyboard.press("Escape"); }
      if (await more.count()) { await more.click(); await page.getByRole("menuitem", { name: /rappel/i }).click(); }
      else await page.getByRole("button", { name: /rappel/i }).first().click();
      await expect(page.getByRole("dialog", { name: "Rappel" })).toBeVisible();
      await check("rappel", ".nyc-remind-panel");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Rappel" })).toHaveCount(0);

      if (await more.count()) { await more.click(); await page.getByRole("menuitem", { name: "Partager la note" }).click(); }
      else await page.getByRole("button", { name: "Partager la note" }).click();
      await expect(page.getByRole("dialog").last()).toBeVisible();
      await check("partage");
      await page.keyboard.press("Escape");

      if (await more.count()) { await more.click(); await page.getByRole("menuitem", { name: "Mettre à la corbeille" }).click(); }
      else await page.getByRole("button", { name: "Mettre à la corbeille" }).click();
      await expect(page.getByRole("searchbox")).toBeVisible();

      await page.getByRole("tab", { name: "Corbeille" }).click();
      await expect(page.locator(".nyn-item").first()).toBeVisible();
      await check("corbeille");
      await page.locator(".nyn-item").first().click();
      await expect(page.getByRole("button", { name: "Restaurer" })).toBeVisible();
      await check("corbeille-note");
      await back();

      await page.getByRole("button", { name: "Importer et exporter" }).click();
      const dialog = page.getByRole("dialog", { name: "Importer et exporter" });
      await expect(dialog).toBeVisible();
      for (const [label, slug] of [["Markdown", "markdown"], ["Obsidian", "obsidian"], ["Notion", "notion"], ["Evernote", "evernote"], ["OneNote", "onenote"], ["Exporter", "exporter"]]) {
        await dialog.getByRole("tab", { name: label }).click();
        await expect(dialog.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true");
        await check(`import-${slug}`);
      }
      expect(failures, failures.join("\n")).toEqual([]);
    });
  }
}
