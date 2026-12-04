// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { splitInterAgent, oneLine } from "../packages/shared/inter-agent-thread.js";

const m = (stableId, direction, kind, extra = {}) => ({ stableId, direction, kind, text: stableId, ...extra });

test("an agent request stays marked and its final reply shows in both places", () => {
  const { main, exchanges, founderMessages } = splitInterAgent([m("f1", "in", "founder"), m("r1", "out", "reply", { final: true }), m("a1", "in", "agent", { from: "Finance" }), m("r2", "out", "reply", { final: true })]);
  assert.deepEqual(main.map((x) => x.stableId), ["f1", "r1", "a1", "r2"]);
  assert.equal(main[2].exchange, exchanges[0]);
  assert.deepEqual(exchanges[0].replies.map((x) => x.stableId), ["r2"]);
  assert.deepEqual(founderMessages.map((x) => x.stableId), ["f1", "r1", "r2"]);
});

test("the founder never loses the answer to a request still open when an agent writes", () => {
  const { main, exchanges } = splitInterAgent([m("f1", "in", "founder"), m("a1", "in", "agent"), m("r1", "out", "reply", { final: true }), m("r2", "out", "reply", { final: true })]);
  assert.deepEqual(main.map((x) => x.stableId), ["f1", "a1", "r1", "r2"]);
  assert.deepEqual(exchanges[0].replies.map((x) => x.stableId), ["r2"]);
});

test("a progress note does not close the founder request", () => {
  const { main } = splitInterAgent([m("f1", "in", "founder"), m("a1", "in", "agent"), m("n", "out", "reply", { final: false }), m("r1", "out", "reply", { final: true })]);
  assert.deepEqual(main.map((x) => x.stableId), ["f1", "a1", "n", "r1"]);
});

test("a new founder message ends the agent exchange", () => {
  const { main, exchanges } = splitInterAgent([m("a1", "in", "agent"), m("r1", "out", "reply", { final: true }), m("f1", "in", "founder"), m("r2", "out", "reply", { final: true })]);
  assert.deepEqual(exchanges[0].replies.map((x) => x.stableId), ["r1"]);
  assert.deepEqual(main.map((x) => x.stableId), ["a1", "r1", "f1", "r2"]);
});

test("oneLine flattens and clips previews", () => {
  assert.equal(oneLine("a\n\n b"), "a b");
  assert.equal(oneLine("x".repeat(20), 5), "xxxx…");
});

test("surfaces a final reply that waits for the founder, and keeps it in the thread", () => {
  const ask = { direction: "out", stableId: "2", text: "Réponds « ok » pour valider ces 5 recommandations." };
  const { main, exchanges, founderMessages } = splitInterAgent([{ direction: "in", kind: "agent", from: "feat/legal-pages", stableId: "1", text: "Prêt" }, ask]);
  assert.equal(exchanges[0].replies.length, 1);
  assert.equal(main.at(-1).answersAgent, "feat/legal-pages");
  assert.ok(founderMessages.some((message) => message.stableId === "2"));
});

test("surfaces every final reply except bare acknowledgements and progress notes", () => {
  const replies = [
    { direction: "out", stableId: "2", final: false, text: "Je déploie, ça te va ?" },
    { direction: "out", stableId: "3", text: "Reçu." },
    { direction: "out", stableId: "4", text: "No response requested." },
    { direction: "out", stableId: "5", text: "Tout est prêt, il faudrait trancher le point sur l'âge minimum." },
    { direction: "out", stableId: "6", text: "Ok, mais tu préfères 15 ou 18 ?" },
  ];
  const { main, exchanges } = splitInterAgent([{ direction: "in", kind: "agent", from: "A", stableId: "1", text: "Go" }, ...replies]);
  assert.deepEqual(main.map((message) => message.stableId), ["1", "5", "6"]);
  assert.equal(exchanges[0].replies.length, 5);
});
