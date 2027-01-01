// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { unstickPlan } from "./submit-confirm.js";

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
