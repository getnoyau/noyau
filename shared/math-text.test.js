// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { prepareMath } from "./math-text.js";

test("formules en ligne et en bloc reconnues", () => {
  assert.deepEqual(prepareMath("Soit $x^2 + 1$ positif."), { text: "Soit $x^2 + 1$ positif.", math: true });
  assert.equal(prepareMath("La variable $n$ compte les lignes.").math, true);
  assert.equal(prepareMath("Complexité $O(n)$.").math, true);
  assert.equal(prepareMath("$$\n\\sum_{i=1}^n i\n$$").math, true);
  assert.equal(prepareMath("Soit \\(a+b\\) et \\[c^2\\]").text, "Soit $a+b$ et $$c^2$$");
});

test("les montants restent du texte", () => {
  const out = prepareMath("Ça coûte $5 et $10 par mois, soit $ 15.");
  assert.equal(out.math, false);
  assert.equal(out.text, "Ça coûte $5 et $10 par mois, soit $ 15.");
  const mixed = prepareMath("Prix $5 et $10 ; formule $a_1$.");
  assert.equal(mixed.math, true);
  assert.equal(mixed.text, "Prix \\$5 et \\$10 ; formule $a_1$.");
  assert.equal(prepareMath("Total : $20").text, "Total : $20");
});

test("le code n'est jamais modifié", () => {
  const text = "Formule $x_1$.\n\n```bash\necho $HOME $PATH\n```\n\nEt `cost=$5 $x` reste tel quel.";
  const out = prepareMath(text);
  assert.equal(out.math, true);
  assert.ok(out.text.includes("echo $HOME $PATH"));
  assert.ok(out.text.includes("`cost=$5 $x`"));
});
