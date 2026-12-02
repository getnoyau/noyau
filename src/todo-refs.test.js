// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { remarkTodoRefs, todoRef, todoRefFromHref } from "./todo-refs.js";

const run = (tree, refs) => { remarkTodoRefs({ known: new Set(refs) })(tree); return tree; };
const para = (...children) => ({ type: "root", children: [{ type: "paragraph", children }] });

test("todoRef reprend les 4 derniers caractères de l'id", () => {
  assert.equal(todoRef("todo-mx1-7b40"), "*7B40");
});

test("une référence connue dans le texte devient un lien", () => {
  const tree = run(para({ type: "text", value: "Suivi sous *7B40. A faire" }), ["*7B40"]);
  const kids = tree.children[0].children;
  assert.deepEqual(kids.map((k) => k.type), ["text", "link", "text"]);
  assert.equal(kids[0].value, "Suivi sous ");
  assert.equal(kids[1].url, "?todo=7B40");
  assert.equal(kids[1].children[0].value, "*7B40");
  assert.equal(kids[2].value, ". A faire");
});

test("référence inconnue, code et mot collé restent intacts", () => {
  const tree = run(para({ type: "text", value: "*1234 et a*7B40" }, { type: "inlineCode", value: "*7B40" }), ["*7B40"]);
  assert.deepEqual(tree.children[0].children.map((k) => k.type), ["text", "inlineCode"]);
});

test("l'italique *96E3* est reconnu", () => {
  const tree = run(para({ type: "emphasis", children: [{ type: "text", value: "96e3" }] }), ["*96E3"]);
  assert.equal(tree.children[0].children[0].type, "link");
  assert.equal(tree.children[0].children[0].children[0].value, "*96E3");
});

test("todoRefFromHref ne reconnaît que les liens de tâche", () => {
  assert.equal(todoRefFromHref("?todo=7b40"), "*7B40");
  assert.equal(todoRefFromHref("https://x.test/?todo=7B40"), null);
});
