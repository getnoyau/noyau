// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { indexPlaybooks, searchPlaybooks } from "./playbook-search.js";

const CARDS = [
  { id: "store", category: "launch", title: { fr: "Publier l'app", en: "Ship the app" }, summary: { fr: "Fiche et captures", en: "Listing and screenshots" }, preview: { steps: [{ title: { fr: "Créer la clé d'envoi", en: "Create the upload key" } }] } },
  { id: "audit", category: "build", title: { fr: "Audit de sécurité", en: "Security audit" }, summary: { fr: "Code et dépendances", en: "Code and dependencies" }, preview: { steps: [{ title: { fr: "Révoquer une clé", en: "Revoke a key" } }] } },
  { id: "bare", category: "grow", title: { fr: "Newsletter", en: "Newsletter" } },
];
const LABELS = { fr: { launch: "Lancer", build: "Construire", grow: "Grandir" }, en: { launch: "Launch", build: "Build", grow: "Grow" } };
const find = (query, { category, language = "fr" } = {}) => searchPlaybooks(indexPlaybooks(CARDS, (text) => text?.[language] || "", (id) => LABELS[language][id]), { query, category }).map((card) => card.id);

test("an empty or blank query keeps every card", () => {
  assert.deepEqual(find(""), ["store", "audit", "bare"]);
  assert.deepEqual(find("   "), ["store", "audit", "bare"]);
});

test("case and accents are ignored, in the query and in the text", () => {
  assert.deepEqual(find("cle"), ["store", "audit"]);
  assert.deepEqual(find("CLÉ"), ["store", "audit"]);
  assert.deepEqual(find("sécurite"), ["audit"]);
  assert.deepEqual(find("cle\u0301"), ["store", "audit"], "decomposed accent");
});

test("title, description, category and step names are searched", () => {
  assert.deepEqual(find("newsletter"), ["bare"]);
  assert.deepEqual(find("captures"), ["store"]);
  assert.deepEqual(find("construire"), ["audit"]);
  assert.deepEqual(find("revoquer"), ["audit"]);
});

test("several words must all match, in any order and any field", () => {
  assert.deepEqual(find("cle audit"), ["audit"]);
  assert.deepEqual(find("envoi  publier"), ["store"]);
  assert.deepEqual(find("cle newsletter"), []);
});

test("the search combines with the category", () => {
  assert.deepEqual(find("cle", { category: "launch" }), ["store"]);
  assert.deepEqual(find("", { category: "build" }), ["audit"]);
  assert.deepEqual(find("newsletter", { category: "launch" }), []);
});

test("only the current language is searched", () => {
  assert.deepEqual(find("revoke", { language: "en" }), ["audit"]);
  assert.deepEqual(find("revoke"), []);
});
