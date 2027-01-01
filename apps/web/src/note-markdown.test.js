// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { markdownFidelity, markdownManager, roundTrip } from "./note-markdown.js";

// Each block must come back verbatim after being read then written by the visual editor.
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

test("Obsidian syntaxes become nodes, not text", () => {
  const json = markdownManager().parse("==a== [[B]] $c$ [^1]\n\n> [!tip]- T\n> x\n\n[^1]: n\n\n$$\nd\n$$");
  const types = new Set();
  const walk = (node) => { types.add(node.type); (node.content || []).forEach(walk); (node.marks || []).forEach((mark) => types.add(mark.type)); };
  walk(json);
  for (const type of ["highlight", "wikiLink", "mathInline", "footnoteRef", "callout", "footnoteDef", "mathBlock"]) assert.ok(types.has(type), type);
  const callout = json.content.find((node) => node.type === "callout");
  assert.deepEqual(callout.attrs, { kind: "tip", fold: "-", title: "T" });
});

test("Obsidian frontmatter stays as source so metadata is not lost", () => {
  const source = "---\ntags: [atlas]\naliases: [Plan]\n---\n\n# Titre";
  assert.deepEqual(markdownFidelity(source), { faithful: false, output: source });
});
