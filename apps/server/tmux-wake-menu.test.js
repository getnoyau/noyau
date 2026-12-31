// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import fs from "node:fs";
import { endsWithText, hasInput, inputHolds, inputIsEmpty, stillInInput } from "./submit-confirm.js";
import { TmuxController } from "./tmux.js";
import { resolveTrustPrompt } from "./trust-prompt.js";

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

test("a menu that opens while the message is typed is not taken for a delivery", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal();
  const run = controller.run;
  controller.run = async (args) => { if (args.includes("-l")) state.menu = QUESTION; return run(args); };
  await assert.rejects(controller.submit(ID, "Please close the tabs", { force: true }), { publicCode: "message_not_taken" });
  assert.deepEqual([state.sent, state.answered], [[], []], "Enter would have answered the question");
});

test("a menu Noyau does not know gets no Enter", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal({ menu: "  Something new\n\n  ❯ Go ahead\n    Leave it\n\n  space to toggle" });
  controller.store.get().hibernatedAt = null;
  await assert.rejects(controller.submit(ID, "Please close the tabs", { force: true }), { publicCode: "message_not_taken" });
  assert.deepEqual([state.sent, state.answered], [[], []]);
});

test("a CLI that was not listening yet gets the message again, once", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal({ deafKeys: 1 });
  await controller.submit(ID, "Please close the tabs", { force: true });
  assert.deepEqual(state.sent, ["Please close the tabs"]);
});

test("a question of the agent is never answered by a message: a person is told, at once", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal({ menu: QUESTION });
  controller.store.get().hibernatedAt = null;
  await assert.rejects(controller.submit(ID, "Please close the tabs", { force: true }), { publicCode: "composer_covered" });
  assert.deepEqual([state.sent, state.answered], [[], []]);
});

test("only the offer itself, at the bottom of the screen, is dismissed", () => {
  assert.deepEqual(resolveTrustPrompt(OFFER), { keys: [{ key: "C-m" }], label: "Plugin offer" });
  assert.equal(resolveTrustPrompt(OFFER.replace("  ❯ 1.", "    1.").replace("    2. Yes", "  ❯ 2. Yes")), null, "the person moved to another answer");
  assert.equal(resolveTrustPrompt(`${OFFER}\n${composer("hello")}`), null, "a conversation that quotes it");
});

test("an input counts as empty only when it is seen empty", () => {
  assert.equal(inputIsEmpty(composer()), true);
  assert.equal(inputIsEmpty(composer("\x1b[2mTry \"fix lint errors\"\x1b[0m")), true, "a dimmed suggestion is nobody's text");
  assert.equal(inputIsEmpty([RULE, "> Auto mode: edits & safe commands auto-approved (shift+tab to cycle)", RULE, "? for shortcuts"].join("\n")), true, "Antigravity's tip");
  for (const doubt of ["", composer("Please"), OFFER, "❯ ", composer("[Pasted text #1 +4 lines]")]) assert.equal(inputIsEmpty(doubt), false, doubt);
});

test("a long message is recognised by the lines the input still shows", () => {
  const text = Array.from({ length: 40 }, (_, index) => `Line ${index} of a long request`).join("\n");
  assert.equal(inputHolds(composer("Line 38 of a long request\n  Line 39 of a long request"), text), true);
  assert.equal(inputHolds(composer("y"), "y"), true);
  assert.equal(inputHolds(composer(), text), false);
});

const recorded = (name) => fs.readFileSync(new URL(`../../test/fixtures/tui/${name}.txt`, import.meta.url), "utf8");

test("the input is found on recorded Codex and Antigravity screens, with rules around it or without", () => {
  const empty = ["codex/idle", "codex/sent", "codex/busy", "codex-menus/composer", "codex-menus/finished-turn", "antigravity/idle", "antigravity/busy"];
  const written = ["codex/unsent", "codex/multiline-unsent", "codex/longpaste-unsent", "codex/busy-typed", "codex/shell-unsent", "codex-menus/composer-draft", "codex-menus/composer-shell", "antigravity/unsent", "antigravity/multiline-unsent", "antigravity/shell-unsent"];
  for (const name of empty) assert.deepEqual([hasInput(recorded(name)), inputIsEmpty(recorded(name))], [true, true], name);
  for (const name of written) assert.deepEqual([hasInput(recorded(name)), inputIsEmpty(recorded(name))], [true, false], name);
  for (const name of ["approval", "trust", "command-center", "model", "resume", "announcement"]) assert.equal(hasInput(recorded(`codex-menus/${name}`)), false, name);
});

test("rules cut by a narrower window still frame the input", () => {
  const cut = (screen) => screen.split("\n").flatMap((line) => line.match(/.{1,100}/g) || [""]).join("\n");
  assert.equal(inputHolds(cut(recorded("codex-menus/composer-draft")), "hello typed draft"), true);
  assert.equal(inputIsEmpty(cut(recorded("codex-menus/composer"))), true);
  assert.equal(inputIsEmpty(cut(recorded("antigravity/idle"))), true);
  assert.equal(inputHolds(cut(recorded("antigravity/unsent")), "hi, reply with just the word ok"), true);
});

test("a person hears back once Enter is confirmed; only a sender that reports the arrival waits for it", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal();
  controller.store.get().hibernatedAt = null;
  let arrive;
  const arrival = new Promise((resolve) => { arrive = resolve; });
  const followed = [];
  controller.outbox = { add: (_id, text) => ({ text }), entered: async () => {}, release: () => {}, remove: () => {}, settle: (item) => { followed.push(item.text); return arrival; } };
  assert.deepEqual(await controller.submit(ID, "from a person", { force: true, durable: true }), { confirmed: true, retries: 0 });
  let isAnswered = false;
  const waiting = controller.submit(ID, "from an agent", { force: true, durable: true, awaitArrival: true }).then((sent) => { isAnswered = true; return sent; });
  while (state.sent.length < 2) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(isAnswered, false);
  arrive(true);
  assert.equal((await waiting).arrived, true);
  assert.deepEqual(followed, ["from a person", "from an agent"]);
});

test("a program that reads plain lines takes the text when the screen ends with it", () => {
  assert.equal(endsWithText("❯ 1. Yes\n  2. No\nANSWERED\nSummarise this report\n\n", "Summarise this report"), true);
  assert.equal(endsWithText("ANSWERED\nSummarise this\nreport in three", "Summarise this report in three"), true, "cut by the window");
  assert.equal(endsWithText("one\ntwo", "one\ntwo"), true);
  for (const screen of ["", "ANSWERED", "Not Summarise this report", "Summarise this report\n  esc to cancel", OFFER, QUESTION]) assert.equal(endsWithText(screen, "Summarise this report"), false, screen);
  assert.equal(endsWithText("  Search: ab\n  ❯ Go ahead", "ab"), false);
});

// Drawn by Claude Code 2.1 in a window of 50 columns once the text is taller than its input.
const LONG = Array.from({ length: 40 }, (_, index) => `Step ${index} of a request that scrolls`).join("\n");
const scrolled = (text, { above = 28, below = 0 } = {}) => {
  const rule = (arrow, count) => (count ? `─── ${arrow} ${count} more ${"─".repeat(34)}` : "─".repeat(50));
  const lines = text.split("\n").slice(above, below ? -below : undefined).map((line) => `  ${line}`);
  return ["● Done.", "", rule("↑", above), ...lines, rule("↓", below), "", "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
};

test("a text that scrolls in the input is recognised, and is never an empty input", () => {
  for (const screen of [scrolled(LONG), scrolled(LONG, { above: 5 }), scrolled(LONG, { above: 10, below: 9 })]) {
    assert.deepEqual([inputHolds(screen, LONG), stillInInput(screen, LONG), hasInput(screen), inputIsEmpty(screen)], [true, true, true, false], screen);
    assert.deepEqual([inputHolds(screen, "Please close the tabs"), stillInInput(screen, "Please close the tabs")], [false, false], "someone else's text");
  }
  assert.equal(inputHolds(scrolled(LONG, { above: 28 }).replace("28 more", "7543 more"), LONG), false, "the same text many times over");
  assert.equal(inputHolds(scrolled(LONG), `${LONG.split("\n").at(-1)}\nPlease close the tabs`), false, "only one line in common");
  const quoted = `${scrolled(LONG)}\n${composer()}`;
  assert.deepEqual([stillInInput(quoted, LONG), inputIsEmpty(quoted)], [false, true], "a conversation that quotes such a screen");
});

test("a long message in a narrow window goes out once", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal();
  controller.store.get().hibernatedAt = null;
  const screen = async () => (state.input ? scrolled(LONG) : composer());
  Object.assign(controller, { capture: screen, captureVisible: screen, captureStyled: screen });
  await controller.submit(ID, LONG);
  assert.equal(state.sent.length, 1);
});

test("a held message is not typed again over an input Noyau cannot read", { timeout: 30_000 }, async () => {
  const { controller, state } = terminal();
  controller.store.get().hibernatedAt = null;
  let typed = 0;
  const run = controller.run;
  controller.run = async (args) => { if (args.includes("-l")) typed += 1; return run(args); };
  const screen = async () => (state.input ? "● Done.\n\n  an input drawn in a new way" : composer());
  Object.assign(controller, { capture: screen, captureVisible: screen, captureStyled: screen });
  const sending = controller.submit(ID, "Please close the tabs");
  await new Promise((resolve) => { setTimeout(resolve, 9000); });
  assert.equal(typed, 1);
  state.input = "";
  await new Promise((resolve) => { setTimeout(resolve, 3000); });
  assert.equal(typed, 2, "the input was seen empty: the message can be typed");
  Object.assign(controller, { captureStyled: async () => composer(state.input), captureVisible: async () => composer(state.input) });
  await sending;
  assert.equal(state.sent.length, 1);
});
