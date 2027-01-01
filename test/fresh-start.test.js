// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { freshStartPrompt, withoutThread } from "../apps/server/fresh-start.js";

test("a fresh start carries every recent request and the last answer", () => {
  const prompt = freshStartPrompt({ name: "Noyau", messages: [
    { direction: "in", kind: "founder", text: "Corrige le panier" },
    { direction: "out", text: "note", final: false },
    { direction: "in", kind: "agent", from: "Finance", text: "Budget ok" },
    { direction: "out", text: "Panier corrigé", final: true },
    { direction: "in", kind: "founder", text: "Et le thème" },
  ] });
  assert.match(prompt, /^\[noyau:resume\]/);
  assert.match(prompt, /1\. Corrige le panier/);
  assert.match(prompt, /2\. Et le thème/);
  assert.match(prompt, /Finance: Budget ok/);
  assert.match(prompt, /Panier corrigé/);
  assert.doesNotMatch(prompt, /note/);
});

test("work in progress is resumed with what remains and where to look", () => {
  const prompt = freshStartPrompt({ name: "Noyau", wasWorking: true, transcriptPath: "/x/ancien.jsonl", gitStatus: " M src/a.js", gitLog: "abc fix", todos: [{ ref: "*A1B2", text: "Finir le panier" }], messages: [
    { direction: "in", kind: "founder", text: "Première demande" },
    { direction: "out", text: "Fait", final: true },
    { direction: "in", kind: "founder", text: "Refais le thème" },
    { direction: "out", text: "Je modifie le CSS", final: false },
    { direction: "in", kind: "founder", text: "Et aussi le menu" },
  ] });
  assert.match(prompt, /Resume immediately/);
  assert.match(prompt, /unanswered requests:\n- Refais le thème\n- Et aussi le menu/);
  assert.match(prompt, /Je modifie le CSS/);
  assert.match(prompt, /\*A1B2 Finir le panier/);
  assert.match(prompt, /M src\/a\.js/);
  assert.match(prompt, /\/x\/ancien\.jsonl/);
});

test("a fresh context forgets the session and its account guard together", () => {
  const entry = { name: "Atlas", claudeAccountId: "second", threadId: "t", agentSessionId: "s", transcriptPath: "/x.jsonl", conversationId: "c", accountSessionGuard: true };
  assert.deepEqual(withoutThread(entry), { name: "Atlas", claudeAccountId: "second" });
});
