// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { inputHolds, inputIsEmpty, stillInInput, unstickPlan } from "./submit-confirm.js";

const idleClaude = (input = "") => ["● Fini.", "", "─".repeat(40), `> ${input}`, "─".repeat(40), "  ? for shortcuts"].join("\n");

test("auto resume: Enter if the text stayed in the input", () => {
  assert.equal(unstickPlan({ screen: idleClaude("Corrige le test du panier"), text: "Corrige le test du panier" }), "enter");
});

test("auto resume: nothing to retype if the CLI already shows it (no duplicate)", () => {
  const screen = ["> Corrige le test du panier", "", "● Je regarde.", "─".repeat(40), "> ", "─".repeat(40)].join("\n");
  assert.equal(unstickPlan({ screen, text: "Corrige le test du panier" }), "delivered");
});

test("auto resume: busy if a menu is open, agent working, recent send or unreadable screen", () => {
  const text = "Corrige le test du panier";
  assert.equal(unstickPlan({ screen: idleClaude(), text, menu: true }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text, working: true }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text, typedRecently: true }), "busy");
  assert.equal(unstickPlan({ screen: null, text }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text: "  " }), "busy");
});

test("a text with blank lines is seen in the input, whatever the length of its first paragraph", () => {
  const rule = "─".repeat(100);
  const claude = (text) => ["⏺ Working on it", "", rule, ...text.split("\n").map((line, index) => `${index ? "  " : "❯ "}${line}`), rule, "", "  ⏵⏵ bypass permissions on (shift+tab to cycle) · esc to interrupt"].join("\n");
  const codex = (text) => ["• Working on it", "", ...text.split("\n").map((line, index) => `${index ? "  " : "› "}${line}`), "", "  gpt-5 high · ~/projects/atlas"].join("\n");
  for (const text of ["Hi\n\nPlease look at the messages that do not leave.", "Atlas\n·\n17:28\n\nI cannot turn it on myself.\n\nWhat to do:\n\n    Open the project.\n    Start it."]) {
    for (const screen of [claude(text), codex(text)]) {
      assert.equal(inputHolds(screen, text), true, screen);
      assert.equal(stillInInput(screen, text), true, screen);
      assert.equal(inputIsEmpty(screen), false);
      assert.equal(inputHolds(screen, "Another message\n\nthat was never typed here"), false);
    }
    // Sent: the same words sit in the conversation, above an empty input.
    const sent = ["❯ Hi", "", "  Please look at the messages that do not leave.", "", rule, "❯ ", rule, "", "  ⏵⏵ bypass permissions on"].join("\n");
    assert.equal(stillInInput(sent, text), false);
  }
});
