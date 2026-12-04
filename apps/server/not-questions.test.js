// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NotQuestionsStore } from "./not-questions.js";
import { conversationQuestions, extractQuestions } from "../../packages/shared/conversation-timeline.js";
import { inboxItem } from "./inbox.js";
import { answeredQuestions } from "./question-status.js";

test("quoted titles and headings are not questions", () => {
  assert.deepEqual(extractQuestions("Nouveau chapitre « Orbit et Nimbus ont percé, pourquoi pas Atlas ? » en cours.\n## Pourquoi Atlas ?\nOn publie ?"), ["On publie ?"]);
  assert.deepEqual(extractQuestions("Chapitre « pourquoi pas Atlas ?"), []);
});

test("flagged phrases are stored, ignored everywhere and keep the other ids stable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notq-"));
  const store = new NotQuestionsStore({ dataDir: dir });
  store.add("  On publie ça **ce soir** ? ");
  store.add("on publie ça ce soir ?");
  assert.equal(store.list().length, 1);
  assert.deepEqual(new NotQuestionsStore({ dataDir: dir }).examples(), ["on publie ça ce soir ?"]);
  const ignored = store.ignored();
  const messages = [{ direction: "out", stableId: "m1", text: "On publie ça ce soir ?\nTu valides ?" }];
  assert.deepEqual(conversationQuestions(messages, { ignored }).map((q) => [q.id, q.question]), [["m1#1", "Tu valides ?"]]);
  assert.equal(inboxItem({ state: "available", messages: [{ direction: "out", text: "On publie ça ce soir ?", at: 1 }], ignored }).kind, "reply");
  store.remove("On publie ça ce soir ?");
  assert.equal(store.list().length, 0);
  assert.throws(() => store.add(" "), /vide/);
});

test("the classifier sees flagged phrases as examples", async () => {
  let system = "";
  const fetchImpl = async (url, options) => { system = JSON.parse(options.body).messages[0].content; return { ok: true, json: async () => ({ choices: [{ message: { content: "{\"answered\":[],\"notQuestions\":[\"q\"]}" } }] }) }; };
  const result = await answeredQuestions([{ id: "q", question: "Pourquoi pas Noyau ?", replies: [] }], { examples: ["pourquoi pas Atlas ?"], fetchImpl });
  assert.deepEqual(result, ["q"]);
  assert.match(system, /pourquoi pas Atlas \?/);
});
