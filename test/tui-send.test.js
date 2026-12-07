// SPDX-License-Identifier: AGPL-3.0-only
// Send pipeline against per-engine TUI screens (test/fixtures/tui): recorded from the real CLI when installed,
// representative otherwise (see manifest.json). Every engine must answer the same four questions the same way.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SendLedger, blockedScreen, inputRegion, sendNowPlan, stillInInput, unstickPlan } from "../apps/server/submit-confirm.js";
import { agentStatus, paneAgentState } from "../apps/server/agent-status.js";
import { resolveTrustPrompt } from "../apps/server/trust-prompt.js";
import { SUBMIT_WATCH } from "../packages/shared/submit-watch.js";
import { literalKeyCommands, submitTextCommands, terminalSubmitPayload } from "../apps/server/tmux-commands.js";

const root = new URL("./fixtures/tui/", import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("manifest.json", root), "utf8"));
const screen = (engine, state) => fs.readFileSync(new URL(`${engine}/${state}.txt`, root), "utf8");
const { message, multiline } = manifest;

for (const engine of Object.keys(manifest.engines)) {
  test(`${engine}: idle prompt is free, nothing left in the input`, () => {
    const idle = screen(engine, "idle");
    assert.notEqual(paneAgentState(idle), "working");
    assert.equal(stillInInput(idle, message), false);
    assert.equal(unstickPlan({ screen: idle, text: message }), "resend");
  });

  test(`${engine}: busy screen reads as working`, () => {
    const busy = screen(engine, "busy");
    assert.equal(paneAgentState(busy), "working");
    assert.equal(stillInInput(busy, message), false);
  });

  test(`${engine}: message left unsent in the input gets Enter, never a retype`, () => {
    const unsent = screen(engine, "unsent");
    assert.equal(stillInInput(unsent, message), true);
    assert.equal(unstickPlan({ screen: unsent, text: message }), "enter");
    assert.equal(unstickPlan({ screen: unsent, text: message, working: true, typedRecently: true }), "enter");
    assert.equal(sendNowPlan({ screen: unsent, text: message }), "enter");
  });

  test(`${engine}: multi-line message with a quoted "> " line is found in the input`, () => {
    assert.equal(stillInInput(screen(engine, "multiline-unsent"), multiline), true);
  });

  test(`${engine}: sent message is delivered, the input is empty`, () => {
    // Antigravity hit its quota while recording: its "sent" screen is the quota notice under the delivered message.
    const sent = screen(engine, fs.existsSync(new URL(`${engine}/sent.txt`, root)) ? "sent" : "sent-limited");
    assert.equal(stillInInput(sent, message), false);
    assert.equal(unstickPlan({ screen: sent, text: message }), "delivered");
    assert.equal(sendNowPlan({ screen: sent, text: message }), "enter");
    assert.equal(sendNowPlan({ screen: screen(engine, "idle"), text: message }), "retype");
  });
}

test("Claude, Codex and Antigravity: a leading '!' (shell mode) is still detected in the input", () => {
  for (const engine of ["claude", "codex", "antigravity"]) {
    const shell = screen(engine, "shell-unsent");
    assert.equal(stillInInput(shell, engine === "antigravity" ? "!important" : "!important: keep it short"), true, engine);
  }
  // Antigravity's shell mode footer says "esc to cancel" but no turn is running.
  assert.notEqual(paneAgentState(screen("antigravity", "shell-unsent")), "working");
});

test("Claude: a '/' command with its suggestion menu open is still in the input", () => {
  const slash = screen("claude", "slash-unsent");
  assert.equal(inputRegion(slash).trim(), "/hel");
  assert.equal(stillInInput(slash, "/hel"), true);
});

test("Codex: long paste placeholder and a message typed during a turn", () => {
  assert.equal(stillInInput(screen("codex", "longpaste-unsent"), `long paste start ${"x".repeat(1200)}\nend`), true);
  const typed = screen("codex", "busy-typed");
  assert.equal(paneAgentState(typed), "working");
  assert.equal(stillInInput(typed, "then say done"), true);
});

test("Antigravity: quota screen after a send is limited, message delivered", () => {
  const limited = screen("antigravity", "sent-limited");
  assert.equal(paneAgentState(limited), "limited");
  assert.equal(stillInInput(limited, "last line"), false);
});

test("Gemini, Grok, Pi, Copilot: a message typed during a turn is still in the input, the turn still reads as working", () => {
  for (const engine of ["gemini", "grok", "pi", "copilot"]) {
    const typed = screen(engine, "busy-typed");
    assert.equal(paneAgentState(typed), "working", engine);
    assert.equal(stillInInput(typed, "then say done"), true, engine);
    assert.equal(stillInInput(typed, message), false, engine);
  }
});

// Recorded sign-in, folder-trust and missing-key screens. "-typed" ones show what typing the message there did:
// it picked a menu entry, started a device login or landed in an authorization-code field.
const BLOCKED = {
  gemini: ["trust", "trust-typed", "auth", "auth-typed", "authcode", "authcode-typed"],
  copilot: ["trust", "trust-typed"],
  kiro: ["auth", "auth-typed", "trust"],
  grok: ["auth", "auth-typed"],
  cursor: ["auth", "auth-typed", "badkey"],
  pi: ["nokey-sent"],
  freehand: ["trust", "auth"],
};

test("sign-in and trust screens: never reported as sent, never retyped into, the queue holds", () => {
  for (const [engine, states] of Object.entries(BLOCKED)) {
    for (const state of states) {
      const blocked = screen(engine, state);
      const where = `${engine}/${state}`;
      assert.equal(blockedScreen(blocked), true, where);
      assert.equal(unstickPlan({ screen: blocked, text: message }), "busy", where);
      assert.equal(sendNowPlan({ screen: blocked, text: message }), "blocked", where);
      const status = agentStatus({ assistant: engine }, {}, false, Date.now(), blocked);
      assert.equal(status.blocked, true, where);
      assert.notEqual(status.state, "available", where);
    }
  }
});

test("ordinary screens are never taken for a sign-in screen", () => {
  for (const engine of Object.keys(manifest.engines)) {
    for (const state of ["idle", "busy", "unsent", "multiline-unsent"]) assert.equal(blockedScreen(screen(engine, state)), false, `${engine}/${state}`);
  }
  // Engines with their own launch handling may quote these lines in a reply: never held back.
  for (const assistant of ["claude", "codex", "antigravity", "acp"]) assert.equal(blockedScreen(screen("gemini", "trust"), assistant), false, assistant);
  // A sign-in prompt scrolled far up by later output no longer counts.
  assert.equal(blockedScreen(`${screen("kiro", "auth")}\n${"later output\n".repeat(20)}`), false);
});

test("folder-trust menus drawn in a box (Gemini, Copilot) and Kiro's are accepted at launch", () => {
  assert.deepEqual(resolveTrustPrompt(screen("gemini", "trust")).keys, [{ literal: "1" }]);
  assert.deepEqual(resolveTrustPrompt(screen("copilot", "trust")).keys, [{ literal: "1" }]);
  assert.deepEqual(resolveTrustPrompt(screen("kiro", "trust")).keys, [{ key: "C-m" }]);
  assert.deepEqual(resolveTrustPrompt(screen("freehand", "trust")).keys, [{ key: "C-m" }]);
  assert.equal(resolveTrustPrompt(screen("gemini", "auth")), null);
});

test("SendLedger: the client's first automatic resend (8 s) is no longer blocked by the in-flight guard", () => {
  let now = 0;
  const ledger = new SendLedger({ now: () => now });
  ledger.start("a", " hello ");
  assert.equal(ledger.inFlight("a", "hello"), true);
  now = 4_000; // typing + Enter + confirmSubmit (3 × 1.2 s) still running
  assert.equal(ledger.inFlight("a", "hello"), true);
  ledger.settle("a");
  now = 4_000 + ledger.settleMs - 1;
  assert.equal(ledger.inFlight("a", "hello"), true);
  now = SUBMIT_WATCH.autoAfterMs;
  assert.equal(ledger.inFlight("a", "hello"), false);
  assert.equal(unstickPlan({ screen: screen("claude", "idle"), text: "hello", typedRecently: ledger.inFlight("a", "hello") }), "resend");
  assert.equal(ledger.inFlight("a", "other"), false);
  assert.equal(ledger.inFlight("b", "hello"), false);
});

test("SendLedger: a drain that never settles stops blocking after maxMs", () => {
  let now = 0;
  const ledger = new SendLedger({ now: () => now, maxMs: 60_000 });
  ledger.start("a", "hello");
  now = 59_999;
  assert.equal(ledger.inFlight("a", "hello"), true);
  now = 60_000;
  assert.equal(ledger.inFlight("a", "hello"), false);
  ledger.start("a", "next");
  ledger.settle("a");
  const settledAt = ledger.entries.get("a").settledAt;
  now += 10;
  ledger.settle("a");
  assert.equal(ledger.entries.get("a").settledAt, settledAt);
});

test("submitTextCommands: generic engines paste multi-line text in one bracketed paste, a trailing ';' survives tmux", () => {
  const [set, paste, ...rest] = submitTextCommands("t", "gemini", "a\nb;");
  assert.equal(rest.length, 0);
  assert.deepEqual(set.slice(0, 2), ["set-buffer", "-b"]);
  assert.equal(set.at(-1), "a\nb;", "run() escapes the trailing ';' for tmux");
  assert.deepEqual(paste, ["paste-buffer", "-p", "-r", "-d", "-b", set[2], "-t", "t"]);
  const long = submitTextCommands("t", "opencode", `${"x".repeat(7000)}\nend`);
  assert.equal(long.length, 4);
  assert.deepEqual(long[1].slice(0, 3), ["set-buffer", "-a", "-b"]);
  assert.equal(long.slice(0, -1).map((command) => command.at(-1)).join(""), `${"x".repeat(7000)}\nend`);
});

test("submitTextCommands: single-line text and dedicated engines keep their typed payload", () => {
  assert.deepEqual(submitTextCommands("t", "gemini", "one line"), literalKeyCommands("t", "one line"));
  for (const assistant of ["claude", "codex", "antigravity", "acp"]) {
    assert.deepEqual(submitTextCommands("t", assistant, "a\nb"), literalKeyCommands("t", terminalSubmitPayload(assistant, "a\nb")), assistant);
  }
});

test("sendNowPlan: retype only when the message is gone from the screen", () => {
  assert.equal(sendNowPlan({ screen: undefined, text: message }), "enter");
  assert.equal(sendNowPlan({ screen: screen("claude", "idle"), text: "  " }), "enter");
  assert.equal(sendNowPlan({ screen: screen("codex", "idle"), text: message }), "retype");
});

test("submitTextCommands drops invisible characters so Claude Code does not hold the message", () => {
  assert.deepEqual(submitTextCommands("t", "claude", "Envoyer\u200B pour\u200E examen"), [["send-keys", "-t", "t", "-l", "--", "Envoyer pour examen"]]);
});
