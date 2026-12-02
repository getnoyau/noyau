// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { heuristicNextPrompt, nextPromptPrompt, parseNextPrompt, NextPromptService, lastFinalAnswer } from "./next-prompt.js";

test("heuristique : offre en fin de réponse ou prochaine étape", () => {
  assert.equal(heuristicNextPrompt("Build vert.\n\nVeux-tu que je lance les tests e2e ?"), "Oui, vas-y.");
  assert.equal(heuristicNextPrompt("Done.\n\nWant me to open the PR?"), "Yes, go ahead.");
  assert.equal(heuristicNextPrompt("Fait.\n\n**Prochaine étape :** brancher le cache Redis."), "Vas-y : brancher le cache Redis.");
  assert.equal(heuristicNextPrompt("Tout est poussé."), null);
  assert.equal(heuristicNextPrompt("Pourquoi ça casse ? Le cache était froid.\n\nC'est corrigé."), null);
});

test("prompt et analyse du modèle", () => {
  const prompt = nextPromptPrompt({ name: "Atlas", messages: [{ direction: "in", text: "Corrige le menu" }, { direction: "out", text: "Corrigé, tests verts." }] });
  assert.match(prompt, /Fondateur : Corrige le menu/);
  assert.match(prompt, /Agent : Corrigé/);
  assert.equal(parseNextPrompt('ok {"suggestion":"« Pousse la branche. »"}'), "Pousse la branche.");
  assert.equal(parseNextPrompt('{"suggestion":""}'), null);
});

test("un seul appel par réponse", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, json: async () => ({ choices: [{ message: { content: '{"suggestion":"Ouvre la PR."}' } }] }) }; };
  const service = new NextPromptService({ url: "http://llm", fetchImpl });
  assert.equal(await service.generate("k", { messages: [] }), "Ouvre la PR.");
  assert.equal(await service.generate("k", { messages: [] }), "Ouvre la PR.");
  assert.equal(calls, 1);
});

test("réponse finale requise", () => {
  assert.equal(lastFinalAnswer([{ direction: "out", text: "ok" }, { direction: "in", text: "?" }]), null);
  assert.equal(lastFinalAnswer([{ direction: "out", text: "note", final: false }]), null);
  assert.equal(lastFinalAnswer([{ direction: "out", text: "ok" }, { direction: "in", kind: "incident", text: "x" }]).text, "ok");
});
