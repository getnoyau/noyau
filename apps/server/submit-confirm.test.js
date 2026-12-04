// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { TERMINAL_WRITE_TYPES, confirmSubmitted, stillInInput, stripInvisible, unstickPlan } from "./submit-confirm.js";

const idleClaude = (input = "") => ["● Fini.", "", "─".repeat(40), `> ${input}`, "─".repeat(40), "  ? for shortcuts"].join("\n");

test("auto resume: Enter if the text stayed in the input", () => {
  assert.equal(unstickPlan({ screen: idleClaude("Corrige le test du panier"), text: "Corrige le test du panier" }), "enter");
});

test("auto resume: resend if the text never reached the CLI", () => {
  assert.equal(unstickPlan({ screen: idleClaude(), text: "Corrige le test du panier" }), "resend");
});

test("auto resume: nothing to retype if the CLI already shows it (no duplicate)", () => {
  const screen = ["> Corrige le test du panier", "", "● Je regarde.", "─".repeat(40), "> ", "─".repeat(40)].join("\n");
  assert.equal(unstickPlan({ screen, text: "Corrige le test du panier" }), "delivered");
});

test("auto resume: message received then scrolled off screen, found in the history", () => {
  assert.equal(unstickPlan({ screen: idleClaude(), history: "> Corrige le test du panier\n● Fait.", text: "Corrige le test du panier" }), "delivered");
});

test("auto resume: busy if a menu is open, agent working, recent send or unreadable screen", () => {
  const text = "Corrige le test du panier";
  assert.equal(unstickPlan({ screen: idleClaude(), text, menu: true }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text, working: true }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text, typedRecently: true }), "busy");
  assert.equal(unstickPlan({ screen: null, text }), "busy");
  assert.equal(unstickPlan({ screen: idleClaude(), text: "  " }), "busy");
});

test("unstick-auto is a write: refused in read-only mode", () => {
  assert.ok(TERMINAL_WRITE_TYPES.includes("unstick-auto"));
});

test("a quoted line inside the typed message is not taken for the prompt", () => {
  const text = "[11/30 7:46 PM] Mara in reply to Sam:\n> Perfect! Own name?\nOwn name\n> Also, please confirm the dates?\nConfirm";
  const screen = ["● OK", "", "─".repeat(40), "❯ [11/30 7:46 PM] Mara in reply to Sam:", "  > Perfect! Own name?", "  Own name", "  > Also, please confirm the dates?", "  Confirm", "─".repeat(40), "  ⏵⏵ bypass permissions on"].join("\n");
  assert.equal(stillInInput(screen, text), true);
  assert.equal(unstickPlan({ screen, text, working: true }), "enter");
  const sent = ["❯ [11/30 7:46 PM] Mara in reply to Sam:", "  > Also, please confirm the dates?", "● OK", "─".repeat(40), "❯ ", "─".repeat(40)].join("\n");
  assert.equal(stillInInput(sent, text), false);
});

test("stripInvisible removes what Claude Code would strip and keeps composed emojis", () => {
  assert.equal(stripInvisible("Re\u200Blease\u200E notes\uFEFF \u202Aok\u202C\u{E0041}"), "Release notes ok");
  assert.equal(stripInvisible("a\u200Db\uFE0Fc"), "abc");
  for (const emoji of ["❤️‍🔥", "👩🏽‍💻", "1️⃣", "👨‍👩‍👧"]) assert.equal(stripInvisible(emoji), emoji);
});

test("a long paste Claude Code holds for review is still waiting, so Enter goes again", async () => {
  // Recorded: a Play Console paste with one invisible character; the input box scrolled its prompt line away.
  const held = ["✻ Crunched for 10s · done 23:45", "     Removed 1 invisible character · review and press Enter to send", "─── ↑ 66 more ─────────────", "  Release notes", "  Terms of Service", "─".repeat(40), "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
  assert.equal(stillInInput(held, "Tester et publier\u200B Production"), true);
  assert.equal(unstickPlan({ screen: held, text: "Tester et publier", working: true }), "enter");
  const screens = [held, idleClaude()];
  let enters = 0;
  const result = await confirmSubmitted({ capture: async () => screens.shift(), pressEnter: async () => { enters += 1; }, text: "Tester", wait: async () => {} });
  assert.deepEqual([result.confirmed, enters], [true, 1]);
});
