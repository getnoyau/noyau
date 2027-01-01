// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { InboxService, inboxItem } from "./inbox.js";
import { parsePanePrompt } from "./pane-prompt.js";
import { PLAN_MARKER, planRequest, stripPlanInstruction } from "../../packages/shared/plan-mode.js";

const out = (text, extra = {}) => ({ direction: "out", text, at: "2026-11-11T10:00:00Z", ...extra });
const inn = (text) => ({ direction: "in", text, at: "2026-11-11T09:00:00Z" });

test("inbox: plan, question, answer, nothing after a new send", () => {
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out(`Étapes…\n${PLAN_MARKER}`)] }).kind, "plan");
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out("Je déploie maintenant ?")] }).kind, "question");
  assert.equal(inboxItem({ state: "available", messages: [inn("x"), out("Fait."), out("note", { final: false })] }).kind, "reply");
  assert.equal(inboxItem({ state: "available", messages: [out("Fait."), inn("merci")] }), null);
  assert.equal(inboxItem({ state: "working", messages: [out("Fait.")] }), null);
  assert.equal(inboxItem({ state: "waiting", panePrompt: { question: "Autoriser ?" } }).text, "Autoriser ?");
  assert.equal(inboxItem({ state: "limited" }).kind, "limit");
});

test("search: all words, accent-insensitive, most recent first", () => {
  const entries = [
    { session: { id: "a", name: "A" }, messages: [out("Le déploiement a échoué", { at: "2026-11-10T00:00:00Z" })] },
    { session: { id: "b", name: "B" }, messages: [inn("relance le deploiement echoue"), out("autre chose")] },
  ];
  const hits = InboxService.search(entries, "deploiement échoué");
  assert.deepEqual(hits.map((hit) => hit.sessionId), ["b", "a"]);
  assert.deepEqual(InboxService.search(entries, " "), []);
});

test("plan first: instruction added then hidden in the display", () => {
  const sent = planRequest("Refais la page");
  assert.match(sent, new RegExp(PLAN_MARKER));
  assert.deepEqual(stripPlanInstruction(sent), { text: "Refais la page", plan: true });
});

const menu = (command) => ["Bash command", `  ${command}`, "Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)", "", "Esc to cancel"];
const waitingFor = (lines, calls = []) => inboxItem({ state: "waiting", panePrompt: parsePanePrompt(lines.join("\n")), calls }).text;
const running = (command) => ({ id: command, kind: "command", name: "Bash", status: "running", title: command, command, detail: "Tidy up" });

test("an open permission is said by its exact command, whatever older menu is still on the screen", () => {
  const command = "rm *_old.log > /dev/null # `x`";
  assert.equal(waitingFor([...menu(command), ...menu(command)], [running(command), running("npm test")]), command);
  // The transcript does not know it: the terminal's own text, as on the card.
  assert.equal(waitingFor([...menu("npm run wipe"), ...menu("npm run wipe")], [running("npm test")]), "Bash command npm run wipe");
});

test("a question is said in its own words, and an unknown one is not guessed", () => {
  const colour = ["Which colour?", "❯ 1. Red", "  2. Blue", "", "Enter to select · Esc to cancel"];
  assert.equal(waitingFor(colour), "Which colour?");
  assert.equal(waitingFor([...colour, ...colour]), "Which colour?");
  assert.deepEqual(inboxItem({ state: "waiting" }), { kind: "prompt", ask: "unknown", text: "Waiting for your answer.", isUnknown: true });
  assert.equal(inboxItem({ state: "waiting", panePrompt: { question: "❯ 1. Yes 2. No Which one?", options: [] } }).text, "Waiting for your answer.");
});

test("a long text is cut between two words and says so, a line break stays visible", () => {
  const long = Array.from({ length: 60 }, (_, index) => `file-${index}`).join(" ");
  const text = waitingFor(menu(`cp ${long} b/`), [running(`cp ${long} b/`)]);
  assert.match(text, /^cp file-0 .* file-\d+…$/);
  assert.ok(text.length <= 220 && long.includes(text.slice(3, -1)));
  assert.equal(waitingFor(menu("npm test\n  rm -rf x"), [running("npm test\nrm -rf x")]), "npm test↵ rm -rf x");
});

test("each request of an agent has its own key, which its countdown does not change", () => {
  const countdown = (left) => ["⚠ Claude Code will automatically block this", `request in ${left}, to avoid holding up an`, "unattended session"];
  const key = (command, left, calls = []) => {
    const lines = menu(command);
    return inboxItem({ state: "waiting", panePrompt: parsePanePrompt([...lines.slice(0, 2), ...countdown(left), ...lines.slice(2)].join("\n")), calls }).ask;
  };
  for (const calls of [[], [running("npm test"), running("npm run wipe")]]) {
    assert.equal(key("npm test", "1:38", calls), key("npm test", "59s", calls));
    assert.notEqual(key("npm test", "1:38", calls), key("npm run wipe", "1:38", calls));
  }
  const question = (text) => inboxItem({ state: "waiting", panePrompt: parsePanePrompt(`${text}\n❯ 1. Red\n  2. Blue\n\nEnter to select · Esc to cancel`) }).ask;
  assert.notEqual(question("Which colour?"), question("Which door?"));
});
