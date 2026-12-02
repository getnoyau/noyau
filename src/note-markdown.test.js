// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { alignTaskSiblings, markdownFidelity, markdownManager, roundTrip, wikiParts } from "./note-markdown.js";

// Chaque bloc doit revenir mot pour mot après lecture puis écriture par l'éditeur visuel.
const EXACT = [
  "# Titre 1\n\n## Titre 2\n\n### Titre 3\n\n#### Titre 4\n\n##### Titre 5\n\n###### Titre 6",
  "Du **gras**, de l'*italique*, du ~~barré~~, du ==surligné== et du `code`.",
  "==**gras surligné**== puis ==a==",
  "Voir [[Plan Atlas]], [[Plan Atlas#Objectifs|les objectifs]] et ![[schema.png|300]].",
  "Lien interne [Revue API](?session=s-1) et [site](https://example.com).",
  "- un\n- deux\n  - deux bis\n\n1. premier\n2. second\n\n- [ ] à faire\n- [x] fait",
  "Avant\n\n---\n\nAprès",
  "> [!warning]- Attention au déploiement\n> Ne pas couper le service.\n>\n> - point un\n> - point deux",
  "> [!tip] Astuce\n> Corps de l'astuce.",
  "> [!note]\n> Sans titre.",
  "> [!info]+ Ouvert\n> > [!quote] Imbriqué\n> > Texte",
  "Une phrase avec note[^1] et une autre[^long].\n\n[^1]: Première note.\n\n[^long]: Seconde note avec **gras**.",
  "La formule $e^{i\\pi} + 1 = 0$ est célèbre, comme $x_1$.",
  "$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$",
  "```js\nconst a = 1; // [[pas un lien]] ==ni surligné==\n```",
  "```mermaid\ngraph TD\n  A --> B\n```",
  "| Étape       | Qui  |\n| ----------- | ---- |\n| Bêta        | Alex |\n| [[Annonce]] | Léa  |",
  "Des #tags, #projet/atlas et #2026-plan dans le texte.",
  "#tag en tête de ligne",
  "Prix : 5 $ et 10 $, a_b_c, 2 * 3 = 6, x < y & z.",
  "Texte <u>souligné</u> et<br>retour.",
  "<div align=\"center\">\n  <img src=\"a.png\">\n</div>",
  "<!-- commentaire caché -->",
  "%%commentaire Obsidian%%",
  "Paragraphe ^bloc-id",
  "Ligne un  \nLigne deux",
];

for (const source of EXACT) {
  test(`aller-retour exact : ${source.split("\n")[0].slice(0, 50)}`, () => {
    assert.equal(roundTrip(source), source);
    assert.equal(markdownFidelity(source).faithful, true);
  });
}

test("les syntaxes Obsidian deviennent des nœuds, pas du texte", () => {
  const json = markdownManager().parse("==a== [[B]] $c$ [^1]\n\n> [!tip]- T\n> x\n\n[^1]: n\n\n$$\nd\n$$");
  const types = new Set();
  const walk = (node) => { types.add(node.type); (node.content || []).forEach(walk); (node.marks || []).forEach((mark) => types.add(mark.type)); };
  walk(json);
  for (const type of ["highlight", "wikiLink", "mathInline", "footnoteRef", "callout", "footnoteDef", "mathBlock"]) assert.ok(types.has(type), type);
  const callout = json.content.find((node) => node.type === "callout");
  assert.deepEqual(callout.attrs, { kind: "tip", fold: "-", title: "T" });
});

test("une variante d'écriture équivalente est acceptée, sans perte", () => {
  for (const source of ["* a\n* b", "| A | B |\n|:-|-:|\n| 1 | [[x]] |", "__gras__ et _italique_", "1) un\n2) deux", "Titre\n====="]) {
    assert.equal(markdownFidelity(source).faithful, true, source);
  }
});

test("le texte ressemblant à de la syntaxe reste du texte après réécriture", () => {
  const manager = markdownManager();
  const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "1. pas une liste, [[pas un lien]], `pas du code`, $5$" }] }, { type: "paragraph", content: [{ type: "text", text: "# pas un titre" }] }] };
  const markdown = manager.serialize(doc);
  const again = manager.parse(markdown);
  assert.equal(again.content.length, 2);
  assert.deepEqual(again.content.map((node) => node.type), ["paragraph", "paragraph"]);
  assert.equal(again.content[0].content.map((node) => node.text).join(""), doc.content[0].content[0].text);
  assert.equal(again.content[1].content[0].text, "# pas un titre");
});

test("wikiParts : cible, alias, intégration", () => {
  assert.deepEqual(wikiParts("[[Plan Atlas#Objectifs|les objectifs]]"), { embed: false, target: "Plan Atlas", label: "les objectifs" });
  assert.deepEqual(wikiParts("![[schema.png|300]]"), { embed: true, target: "schema.png", label: "schema.png" });
  assert.equal(wikiParts("[[Note#Section]]").label, "Note › Section");
});

test("le frontmatter Obsidian reste en source pour éviter de perdre les métadonnées", () => {
  const source = "---\ntags: [atlas]\naliases: [Plan]\n---\n\n# Titre";
  assert.deepEqual(markdownFidelity(source), { faithful: false, output: source });
});

test("a checklist under a numbered item keeps its items as siblings in the visual editor", () => {
  const source = "## Urgent\n\n1. **Stripe**\n   - [x] compte\n   - [ ] factures\n   - [ ] PayPal\n2. GitHub";
  assert.equal(roundTrip(source), source);
  assert.equal(markdownFidelity(source).faithful, true);
  const item = markdownManager().parse(source).content[1].content[0];
  assert.deepEqual(item.content[1].content.map((task) => task.content.length), [1, 1, 1]);
});

test("alignTaskSiblings only snaps items less than two columns deeper, real nesting stays", () => {
  assert.equal(alignTaskSiblings("- [x] a\n - [ ] b"), "- [x] a\n- [ ] b");
  assert.equal(alignTaskSiblings("- [x] a\n  - [ ] b\n   - [ ] c"), "- [x] a\n  - [ ] b\n  - [ ] c");
  assert.equal(alignTaskSiblings("- [x] a\n text"), "- [x] a\n text");
});
