// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { conversationQuestions, extractQuestions } from "../../packages/shared/conversation-timeline.js";
import { inboxItem } from "./inbox.js";
import { answeredQuestions, judgedNotQuestion } from "./question-status.js";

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

test("the classifier sees the context and its not-a-question verdict clears the inbox", async () => {
  let sent = null;
  const fetchImpl = async (_url, { body }) => {
    sent = JSON.parse(JSON.parse(body).messages[1].content);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answered: [], notQuestions: ["a#0"] }) } }] }) };
  };
  const question = "Combien de temps faut-il pour livrer une fonctionnalité ?";
  const closed = await answeredQuestions([{ id: "a#0", question, context: "Exemples de questions pour la FAQ :", replies: [] }], { fetchImpl });
  assert.deepEqual(closed, ["a#0"]);
  assert.equal(sent[0].context, "Exemples de questions pour la FAQ :");
  assert.equal(judgedNotQuestion(question), true);
  const messages = [{ stableId: "a", direction: "out", text: `Exemples pour la FAQ :\n- ${question}` }];
  const asked = [];
  assert.equal(inboxItem({ state: "idle", messages, judged: judgedNotQuestion, classify: (items) => asked.push(items) }).kind, "reply");
  assert.equal(asked.length, 0);
  assert.equal(inboxItem({ state: "idle", messages, classify: (items) => asked.push(items) }).kind, "question");
  assert.equal(asked[0][0].question, question);
});
