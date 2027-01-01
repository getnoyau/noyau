// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parsePanePrompt } from "./pane-prompt.js";
import { askedAbout, isSamePermission, withAsked } from "./permission-subject.js";

const RULE = "─".repeat(80);
const wrap = (text, width = 70) => text.split("\n").flatMap((line) => line.match(new RegExp(`.{1,${width}}`, "g")) || [""]).map((line) => `   ${line}`);
const screen = (command, purpose = "", { title = " Bash command", top = [RULE] } = {}) => [
  ...top, title, "", ...wrap(command), ...(purpose ? wrap(purpose) : []), "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)", "", " Esc to cancel · Tab to amend",
].join("\n");
const call = (id, command, detail = "", status = "running") => ({ id, kind: "command", name: "Bash", command, detail, status });
const asked = (text, calls) => askedAbout(parsePanePrompt(text), calls);

test("the exact command is shown, and the agent's description apart from it", () => {
  const command = "psql -c 'drop table orders'";
  const result = asked(screen(command, "List the orders"), [call("a", command, "List the orders")]);
  assert.deepEqual([result.source, result.callId, result.text, result.purpose, result.isShortened], ["call", "a", command, "List the orders", false]);
});

test("a guess the terminal contradicts is not shown", () => {
  const result = asked(screen("rm -rf ./orders", "Clean"), [call("a", "npm test", "Run the tests")]);
  assert.equal(result.source, "terminal");
  assert.match(result.text, /rm -rf \.\/orders/);
  assert.doesNotMatch(result.text, /npm test/);
});

test("an answer counts only for what was shown", () => {
  const calls = [call("a", "npm test"), call("b", "rm -rf ./orders")];
  const read = (text, known = calls) => withAsked(parsePanePrompt(text), known);
  const shown = read(screen("npm test"));
  const same = (text, known, body) => isSamePermission(parsePanePrompt(text), known, body);
  const body = { fingerprint: shown.fingerprint, askedKey: shown.asked.key };
  assert.equal(same(screen("npm test"), calls, body), true);
  assert.equal(same(screen("rm -rf ./orders"), calls, body), false);
  assert.equal(same(screen("rm -rf ./orders"), calls, { fingerprint: shown.fingerprint }), false);
  // Shown from the terminal, then found in the transcript.
  const early = read(screen("npm test"), []);
  assert.equal(same(screen("npm test"), calls, { fingerprint: early.fingerprint, askedKey: early.asked.key }), true);
  // Two long commands that only differ by their beginning have the same fingerprint.
  const long = (start) => screen(`${start} ${"x".repeat(400)}`);
  const first = read(long("ls"), []);
  assert.equal(first.fingerprint, read(long("rm"), []).fingerprint);
  assert.equal(same(long("rm"), [], { fingerprint: first.fingerprint, askedKey: first.asked.key }), false);
  assert.equal(shown.screen, undefined);
});
