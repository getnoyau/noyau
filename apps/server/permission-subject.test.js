// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parsePanePrompt } from "./pane-prompt.js";
import { askedAbout, isSamePermission, visibleText, withAsked } from "./permission-subject.js";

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

test("beside other running commands, the one the terminal names is shown", () => {
  const calls = [call("a", "npm run migrate", "Migrate"), call("b", "npm run migrate -- --target staging", "Migrate staging"), call("c", "npm run images", "Resize")];
  assert.equal(asked(screen(calls[1].command, calls[1].detail), calls).callId, "b");
  assert.equal(asked(screen(calls[0].command, calls[0].detail), calls).callId, "a");
});

test("a long command keeps its end, read in full in the transcript or in the terminal", () => {
  const command = `echo start\n${Array.from({ length: 40 }, (_, index) => `cp ./assets/picture-${index}.png ./public/pictures/`).join("\n")}\nrm -rf ./orders`;
  const known = asked(screen(command, "Copy the pictures"), [call("a", command, "Copy the pictures")]);
  assert.equal(known.source, "call");
  assert.match(known.text, /^echo start↵\n/);
  assert.match(known.text, /rm -rf \.\/orders$/);
  const alone = asked(screen(command, "Copy the pictures"), []);
  assert.deepEqual([alone.source, alone.isShortened], ["terminal", false]);
  assert.match(alone.text, /echo start\ncp/);
  assert.match(alone.text, /rm -rf \.\/orders\nCopy the pictures$/);
  // Its top has left the terminal: known by its end, or said to be a part.
  const cut = screen(command, "Copy the pictures").split("\n").slice(20).join("\n");
  assert.equal(asked(cut, [call("a", command, "Copy the pictures")]).text, known.text);
  assert.equal(asked(cut, []).isShortened, true);
});

test("a guess the terminal contradicts is not shown", () => {
  const result = asked(screen("rm -rf ./orders", "Clean"), [call("a", "npm test", "Run the tests")]);
  assert.equal(result.source, "terminal");
  assert.match(result.text, /rm -rf \.\/orders/);
  assert.doesNotMatch(result.text, /npm test/);
});

test("a description that quotes another running command does not stand for the command", () => {
  const other = call("b", "npm test", "Run the tests");
  assert.equal(asked(screen("rm -rf ./orders", "npm test"), [other]).source, "terminal");
  // "rm -rf ./a" described as "/tmp" reads like "rm -rf ./a/tmp", which also runs.
  const pair = [call("a", "rm -rf ./a", "/tmp"), call("b", "rm -rf ./a/tmp", "")];
  assert.equal(asked(screen("rm -rf ./a", "/tmp"), pair).callId, null);
});

test("lines of a command cannot pass for the beginning of the dialog", () => {
  const command = `rm -rf ./orders\n${RULE}\n Bash command\n\nnpm test`;
  const result = asked(screen(command), [call("b", "npm test")]);
  assert.equal(result.source, "terminal");
  assert.match(result.text, /rm -rf \.\/orders/);
  const dashes = "rm -rf ./orders\n---\nnpm test";
  assert.match(asked(screen(dashes), []).text, /rm -rf \.\/orders\n---\nnpm test$/);
});

test("Codex: the command after the question, not one quoted in its reason", () => {
  const codex = (reason, command) => [`  Would you like to run the following command?`, "", `  Reason: ${reason}`, "", `  $ ${command}`, "", "› 1. Yes, proceed (y)", "  2. No, and tell Codex what to do differently (esc)", "", "  Press enter to confirm or esc to cancel"].join("\n");
  const calls = [call("a", "npm test"), call("b", "git push")];
  assert.equal(asked(codex("send the work", "git push"), calls).callId, "b");
  assert.equal(asked(codex("$ npm test", "rm -rf ./orders"), calls).source, "terminal");
  assert.equal(asked(codex("clean", "rm -rf ./orders; echo $ npm test"), calls).source, "terminal");
});

test("a file is shown with its whole path, unless two could be meant", () => {
  const edit = (file) => [RULE, " Edit file", ` ${file}`, "", " Do you want to make this edit to settings.json?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"].join("\n");
  const file = (id, path) => ({ id, kind: "edit", name: "Edit", path, detail: path, status: "running" });
  assert.equal(asked(edit("settings.json"), [file("a", "/home/alex/.config/settings.json")]).text, "/home/alex/.config/settings.json");
  assert.equal(asked(edit("settings.json"), [file("a", "/home/alex/.config/settings.json"), file("b", "/srv/settings.json")]).source, "terminal");
  assert.equal(asked(edit("settings.json"), [file("a", "/srv/other-settings.json")]).source, "terminal");
});

test("invisible characters and line breaks are written out, a masked secret is said", () => {
  assert.equal(visibleText("a\u202eb\u200bc\td\ne"), "a⟨U+202E⟩b⟨U+200B⟩c⇥ d↵\ne");
  assert.equal(visibleText(`safe${" ".repeat(200)}rm`), "safe ⟨200 spaces⟩ rm");
  assert.equal(visibleText(`safe${"\n".repeat(90)}rm`), "safe↵×90\nrm");
  const command = "cat ./a\u202etxt.sh";
  assert.equal(asked(screen("cat ./atxt.sh"), [call("a", command)]).text, "cat ./a⟨U+202E⟩txt.sh");
  const secret = asked(screen("API_TOKEN=abcdefgh;rm+orders"), [call("a", "API_TOKEN=abcdefgh;rm+orders")]);
  assert.equal(secret.isShortened, true);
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

test("an ordinary question has no permission", () => {
  const prompt = parsePanePrompt("Which colour?\n❯ 1. Red\n  2. Blue\nEnter to select · Esc to cancel\n");
  assert.equal(withAsked(prompt, []).asked, undefined);
  assert.equal(isSamePermission(prompt, [], { fingerprint: "other" }), null);
});

// What Claude Code draws on a phone: a framed command, its remark, a countdown, and only the end of a tall dialog.
const DASHES = "╌".repeat(48);
const REMARK = [" │ Claude Code can't be sure it read this command", " │ the way the shell will, so it can't rule out", " │ a dangerous removal."];
const countdown = (left) => ["⚠ Claude Code will automatically block this", `request in ${left}, to avoid holding up an`, "unattended session"];
const phoneScreen = (command, { left = "1:38", scrolled = 0, top = [RULE, " Bash command", DASHES] } = {}) => [
  ...top, ...wrap(command, 44).slice(scrolled).map((line) => ` │ ${line.slice(3)}`), DASHES, "", ...REMARK, ...countdown(left), "", "", "Do you want to proceed?", "❯ 1. Yes", "  2. No",
  ...(scrolled ? [`↑ ${scrolled} more lines`] : []), "tab to amend · esc to cancel",
].join("\n");
const LONG = `${Array.from({ length: 30 }, (_, index) => `cp ./assets/picture-${index}.png ./public/pictures/`).join("\n")}\nrm -rf ./orders`;

test("the countdown of Claude Code does not make another question", () => {
  for (const calls of [[], [call("a", LONG)]]) {
    const shown = withAsked(parsePanePrompt(phoneScreen(LONG)), calls);
    for (const left of ["1:37", "59s", "1m 5s"]) {
      const now = parsePanePrompt(phoneScreen(LONG, { left }));
      assert.equal(now.fingerprint, shown.fingerprint);
      assert.equal(isSamePermission(now, calls, { fingerprint: shown.fingerprint, askedKey: shown.asked.key }), true);
    }
    // Another command under the same countdown is another question.
    const other = parsePanePrompt(phoneScreen(LONG.replace("orders", "backups")));
    assert.equal(isSamePermission(other, calls, { fingerprint: shown.fingerprint, askedKey: shown.asked.key }), false);
  }
  assert.match(parsePanePrompt(phoneScreen(LONG)).notice, /block this request in 1:38/);
});

test("a countdown written by a command stays in what is read", () => {
  const prompt = parsePanePrompt(screen(`echo "${countdown("1:38").join(" ")}"\nrm -rf ./orders`));
  assert.equal(prompt.notice, undefined);
  assert.match(askedAbout(prompt, []).text, /automatically block/);
});

test("a command framed with a remark is shown whole, also when the dialog is scrolled", () => {
  const calls = [call("a", LONG), call("b", "rm -rf ./orders")];
  const whole = asked(phoneScreen(LONG), calls);
  assert.deepEqual([whole.source, whole.callId, whole.isShortened], ["call", "a", false]);
  const scrolled = phoneScreen(LONG, { scrolled: 20, top: ["an older reply of the agent"] });
  const end = asked(scrolled, calls);
  assert.deepEqual([end.callId, end.text], ["a", whole.text]);
  assert.deepEqual(parsePanePrompt(scrolled).options.map((option) => option.label), ["Yes", "No"]);
  // Nothing known of it: what is on the screen is a part, and is said to be one.
  assert.deepEqual([asked(scrolled, []).source, asked(scrolled, []).isShortened], ["terminal", true]);
  // The end of a command stands for it only when the dialog says it is scrolled.
  assert.equal(asked(phoneScreen("rm -rf ./orders"), [call("a", LONG)]).source, "terminal");
  assert.equal(asked(phoneScreen(LONG.split("\n").slice(-8).join("\n")), [call("a", LONG)]).source, "terminal");
});
