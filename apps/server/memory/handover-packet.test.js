// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { buildHandover, numberMessages } from "./handover-packet.js";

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
