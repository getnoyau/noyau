// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { InboxService, inboxItem } from "./inbox.js";
import { PLAN_MARKER, planRequest, stripPlanInstruction } from "../shared/plan-mode.js";

const out = (text, extra = {}) => ({ direction: "out", text, at: "2026-11-11T10:00:00Z", ...extra });
const inn = (text) => ({ direction: "in", text, at: "2026-11-11T09:00:00Z" });

test("boîte de réception: plan, question, réponse, rien après un nouvel envoi", () => {
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out(`Étapes…\n${PLAN_MARKER}`)] }).kind, "plan");
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out("Je déploie maintenant ?")] }).kind, "question");
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out("Fait."), out("note", { final: false })] }).kind, "reply");
  assert.equal(inboxItem({ state: "available", messages: [out("Fait."), inn("merci")] }), null);
  assert.equal(inboxItem({ state: "working", messages: [out("Fait.")] }), null);
  assert.equal(inboxItem({ state: "waiting", panePrompt: { question: "Autoriser ?" } }).text, "Autoriser ?");
  assert.equal(inboxItem({ state: "limited" }).kind, "limit");
});

test("recherche: tous les mots, sans accents, plus récent d'abord", () => {
  const entries = [
    { session: { id: "a", name: "A" }, messages: [out("Le déploiement a échoué", { at: "2026-11-10T00:00:00Z" })] },
    { session: { id: "b", name: "B" }, messages: [inn("relance le deploiement echoue"), out("autre chose")] },
  ];
  const hits = InboxService.search(entries, "deploiement échoué");
  assert.deepEqual(hits.map((hit) => hit.sessionId), ["b", "a"]);
  assert.deepEqual(InboxService.search(entries, " "), []);
});

test("plan d'abord: consigne ajoutée puis masquée à l'affichage", () => {
  const sent = planRequest("Refais la page");
  assert.match(sent, new RegExp(PLAN_MARKER));
  assert.deepEqual(stripPlanInstruction(sent), { text: "Refais la page", plan: true });
});
