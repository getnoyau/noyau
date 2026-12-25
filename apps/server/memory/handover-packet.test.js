// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { charsOf } from "./context-blocks.js";
import { buildHandover, idRanges, numberMessages } from "./handover-packet.js";

const ask = (text, extra = {}) => ({ direction: "in", kind: "founder", text, at: "2026-12-25T10:00:00Z", ...extra });
const reply = (text, extra = {}) => ({ direction: "out", kind: "reply", text, at: "2026-12-25T10:05:00Z", final: true, ...extra });
const base = { id: "abc123", source: "Claude", target: "Codex", cwd: "/repo", tokens: 6000, recall: "memory self recall" };
const build = (messages, options = {}) => buildHandover({ ...base, messages: numberMessages(messages), ...options });

const TABLE = "Result:\n\n| Test | State |\n|---|---|\n| unit | green |\n\n```sh\nnpm test\n```";

test("the last exchange is handed over unchanged, tables and code included", () => {
  const { prompt } = build([ask("Build the export."), reply("Started."), ask("Show me the tests."), reply(TABLE)]);
  assert.ok(prompt.includes(TABLE));
  assert.ok(prompt.includes("Show me the tests."));
  assert.match(prompt, /^\[noyau:resume\] You are Codex, taking over from a Claude agent in \/repo/);
  assert.match(prompt, /wait for the user's next request/);
});

test("a request without an answer is resumed, unless a person stopped the agent", () => {
  const messages = [ask("Old."), reply("Done."), ask("Fix the login page, and keep the tests.")];
  assert.match(build(messages).prompt, /## Requests waiting for an answer\n\[abc123\.3 · founder · 2026-12-25 10:00\]\nFix the login page/);
  assert.match(build(messages).prompt, /without waiting for more instructions/);
  const held = build(messages, { isHeld: true }).prompt;
  assert.match(held, /do not resume the work by yourself/);
  assert.doesNotMatch(held, /without waiting for more instructions/);
});

test("every message is included or listed as left out, and the budget always holds", () => {
  const messages = Array.from({ length: 120 }, (_, index) => (index % 2 ? reply(`Reply ${index}. ${"Detail of the work. ".repeat(index * 2)}`) : ask(`Request ${index}. ${"More context here. ".repeat(index)}`)));
  for (const tokens of [800, 3000, 6000, 12_000]) {
    const { prompt, included, omitted, shortened } = build(messages, { tokens, goal: "Ship it", git: { status: " M a.js\n".repeat(400), log: "abc feat" }, todos: [{ text: "Task" }] });
    assert.ok(prompt.length <= charsOf(tokens), `${prompt.length} > ${charsOf(tokens)}`);
    assert.deepEqual([...included, ...omitted].sort((a, b) => a - b), messages.map((_, index) => index + 1));
    for (const n of shortened) assert.match(prompt, new RegExp(`recall abc123\\.${n}\\b`));
    assert.match(prompt, /## Left out/);
  }
});

test("the first request comes along even far from the end", () => {
  const messages = [ask("Create a booking site for hotels."), ...Array.from({ length: 80 }, (_, index) => (index % 2 ? ask(`Step ${index}`) : reply("x ".repeat(900))))];
  assert.match(build(messages).prompt, /## First request of the conversation\n[^\n]*\nCreate a booking site for hotels\./);
});

test("goal, work card, stopped subagents and tasks reach the next engine", () => {
  const { prompt } = build([ask("Go"), reply("Ok")], { goal: "Active goal: ship 1.0", work: "Doing: the importer", todos: [{ ref: "NOY-1", text: "Write docs" }], subagents: [{ running: true, description: "Audit", prompt: "Check every route." }, { running: false, description: "Finished" }] });
  for (const part of [/ship 1\.0/, /Doing: the importer/, /NOY-1 Write docs/, /Audit\nCheck every route\./]) assert.match(prompt, part);
  assert.doesNotMatch(prompt, /Finished/);
});

test("without a recall command nothing points to one", () => {
  const messages = Array.from({ length: 60 }, (_, index) => (index % 2 ? reply("Long reply. ".repeat(300)) : ask("Ask")));
  assert.doesNotMatch(build(messages, { recall: null, tokens: 1500 }).prompt, /recall/);
});

test("earlier handover prompts are not history", () => {
  assert.deepEqual(numberMessages([ask("[noyau:resume] You are Codex…"), ask("Real request")]).map((message) => message.text), ["Real request"]);
});

test("ids left out are given as ranges", () => {
  assert.equal(idRanges("x", [1, 2, 3, 7]), "x.1 to x.3, x.7");
});

// A long conversation: the founder's early words, then long replies that fill the budget several times.
const long = (early) => [...early, ...Array.from({ length: 80 }, (_, index) => (index % 2 ? reply(`Report ${index}. ${"I changed the list and tested it. ".repeat(50)}`) : ask(`Next point ${index}.`))), ask("Add a filter.")];

test("what people asked long ago comes before the long replies of the agent", () => {
  const { prompt } = build(long([ask("Build the shop."), reply("Started."), ask("Never add a dependency."), reply("Noted.")]));
  assert.ok(prompt.includes("Never add a dependency."));
  assert.ok(prompt.length <= charsOf(6000));
});

test("a short yes brings the end of the proposal it answers, not of every reply", () => {
  const { prompt } = build(long([ask("Build the shop."), reply(`${"Long analysis. ".repeat(200)}\n\nI suggest hiding the prices from visitors.`), ask("Yes, do that."), reply("Done."), ask("Ok."), reply("Tested.")]));
  assert.ok(prompt.includes("I suggest hiding the prices from visitors."));
  assert.ok(prompt.length <= charsOf(6000));
});

test("each section kept is reported with its text", () => {
  const parts = [];
  const { prompt } = build([ask("Build the export."), reply("Done.")], { goal: "Ship it", onPart: (title, text) => parts.push([title, text]) });
  assert.deepEqual(parts.map(([title]) => title), ["Goal and work in progress", "Last exchange"]);
  for (const [, text] of parts) assert.ok(prompt.includes(text));
});
