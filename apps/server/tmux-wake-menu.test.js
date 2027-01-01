// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { inputIsEmpty } from "./submit-confirm.js";
import { TmuxController } from "./tmux.js";

const ID = "noyau-agent-asleep";
const RULE = "─".repeat(60);
// Recorded on Claude Code 2.1.358, resuming a conversation that edited .swift files.
const OFFER = [RULE, "  LSP plugin recommendation", "", "  LSP provides code intelligence like go-to-definition and error checking", "", "  Plugin: swift-lsp", "  Marketplace: claude-plugins-official", "  Triggered by: .swift files", "", "  Plugins can run code on your computer, with access to your files and shell.", "", "  Install this LSP plugin?", "", "  ❯ 1. Not now", "    2. Yes, install", "    3. Never for this plugin", "    4. Disable all LSP recommendations", "", "  enter to confirm · esc to cancel"].join("\n");
const QUESTION = [RULE, " ☐ Colour", "", "Which colour?", "", "❯ 1. Red", "  2. Blue", "", "Enter to select · Esc to cancel"].join("\n");
const composer = (input = "") => ["● Done.", RULE, `❯ ${input}`, RULE, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");

/** A Claude terminal in memory: a menu ignores letters and closes on Enter, the composer takes them. */
function terminal({ menu = null, deafKeys = 0 } = {}) {
  const state = { menu, input: "", sent: [], answered: [], deaf: deafKeys };
  const screen = () => state.menu || composer(state.input);
  const entry = { assistant: "claude", hibernatedAt: "2026-12-30T00:00:00Z" };
  const controller = new TmuxController({ store: { get: () => entry, set: async () => {} }, workspaceRoot: os.tmpdir() });
  Object.assign(controller, {
    exists: async () => true, capture: async () => screen(), captureVisible: async () => screen(), captureStyled: async () => screen(),
    wake: async () => { entry.hibernatedAt = null; },
    run: async (args) => {
      if (args[0] !== "send-keys") return { stdout: "" };
      const literal = args.includes("-l") ? args.at(-1) : null;
      if (literal !== null) {
        if (state.menu) return { stdout: "" };
        if (state.deaf > 0) state.deaf -= 1; else state.input += literal;
      } else if (args.at(-1) === "C-m") {
        if (state.menu) { state.answered.push(state.menu === OFFER ? "offer" : "question"); state.menu = null; }
        else if (state.input) { state.sent.push(state.input); state.input = ""; }
      }
      return { stdout: "" };
    },
  });
  return { controller, state };
}

test("a message to a sleeping agent that wakes on a plugin offer reaches it, once", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal({ menu: OFFER });
  const wake = controller.wake;
  // As relaunchAgent does: the start screens are answered next to the wake.
  controller.wake = async (id) => { await wake(id); void controller.acceptTrustPrompt(id, { attempts: 3, delay: 50 }); };
  await controller.submit(ID, "Please close the tabs you opened");
  assert.deepEqual(state.sent, ["Please close the tabs you opened"]);
  assert.deepEqual(state.answered, ["offer"]);
});

test("a question of the agent is never answered by a message: a person is told, at once", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal({ menu: QUESTION });
  controller.store.get().hibernatedAt = null;
  await assert.rejects(controller.submit(ID, "Please close the tabs", { force: true }), { publicCode: "composer_covered" });
  assert.deepEqual([state.sent, state.answered], [[], []]);
});

test("an input counts as empty only when it is seen empty", () => {
  assert.equal(inputIsEmpty(composer()), true);
  assert.equal(inputIsEmpty(composer("\x1b[2mTry \"fix lint errors\"\x1b[0m")), true, "a dimmed suggestion is nobody's text");
  assert.equal(inputIsEmpty([RULE, "> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)", RULE, "? for shortcuts"].join("\n")), true, "Antigravity's tip");
  for (const doubt of ["", composer("Please"), OFFER, "❯ ", composer("[Pasted text #1 +4 lines]")]) assert.equal(inputIsEmpty(doubt), false, doubt);
});
