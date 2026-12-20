// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { conversationQuestions, extractQuestions } from "../../packages/shared/conversation-timeline.js";
import { inboxItem } from "./inbox.js";

const script = [
  "Voici le script de la vidéo :",
  "VOIX OFF : Et si ton code se corrigeait tout seul ?",
  "**NARRATEUR :** Tu en as marre des bugs ?",
  "[00:12] Pourquoi attendre ?",
  "- Hook : Tu codes encore à la main ?",
  "",
  "Je le publie ?",
].join("\n");

test("questions inside a script, a table or straight quotes are content, not asks", () => {
  assert.deepEqual(extractQuestions(script), ["Je le publie ?"]);
  assert.deepEqual(extractQuestions("| Q | Pourquoi ? |\nOn y va ?"), ["On y va ?"]);
  assert.deepEqual(extractQuestions('Le titre "Pourquoi Noyau ?" est bon. On garde ?'), ["On garde ?"]);
  // A single short label is the agent talking, not a dialogue.
  assert.deepEqual(extractQuestions("PR : je merge maintenant ?"), ["je merge maintenant ?"]);
  assert.deepEqual(extractQuestions("Q1 : Quel jour ?\nQ2 : Quel lieu ?").length, 2);
});

test("a link's title is a cited source, not a question", () => {
  const sources = [
    "Cinq hashtags au maximum depuis décembre.",
    "",
    "Sources :",
    "- [Instapect — Do Hashtags Work on Instagram in 2026?](https://instapect.com/blog/do-hashtags-work-on-instagram)",
    "- [Why Instagram limits hashtags?][1]",
    "![Does it work?](https://example.com/a.png)",
  ].join("\n");
  assert.deepEqual(extractQuestions(sources), []);
  assert.equal(inboxItem({ state: "available", messages: [{ direction: "out", final: true, text: sources }] }).kind, "reply");
  // A real question next to a link still counts.
  assert.deepEqual(extractQuestions("Voir [le guide](https://example.com). Je le publie ?"), ["Je le publie ?"]);
});

test("a question copied from the founder's own prompt is not asked back", () => {
  const messages = [
    { stableId: "u1", direction: "in", text: "Réécris ce script : « Et si ton code se corrigeait tout seul ? Tu en as marre des bugs ? »" },
    { stableId: "a1", direction: "out", text: "Version courte : Et si ton code se corrigeait tout seul ?\nTu en as marre des bugs ?\n\nÇa te va ?" },
  ];
  assert.deepEqual(conversationQuestions(messages).map((q) => q.question), ["Ça te va ?"]);
  assert.match(conversationQuestions(messages)[0].context, /Ça te va/);
  const item = inboxItem({ state: "idle", messages });
  assert.equal(item.kind, "question");
  assert.equal(item.questions, 1);
});
