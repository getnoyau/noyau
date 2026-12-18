// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { PSEUDO_LOCALE, pseudoLocalize } from "./i18n.js";

test("pseudo-locale accents letters, keeps placeholders and URLs, lengthens and brackets", () => {
  const text = "Open {name} at https://getnoyau.com/docs";
  const pseudo = pseudoLocalize(text);
  assert.match(pseudo, /^⟦Öþéñ \{name\} àt https:\/\/getnoyau\.com\/docs~+⟧$/);
  assert.ok(pseudo.length >= text.length * 1.35 + 2);
  assert.equal(pseudoLocalize(""), "");
});

test("pseudo-locale is off without ?lang=en-XA", () => {
  assert.equal(PSEUDO_LOCALE, false);
});
