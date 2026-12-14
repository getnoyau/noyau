// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { alertExcerpt, attentionAsk, attentionExcerpt } from "./agent-alerts.js";

test("alert excerpts drop markdown and cut on a word", () => {
  assert.equal(alertExcerpt("See [the PR](https://x.test/1) and `npm test`.\n\n```sh\nrm -rf\n```"), "See the PR and npm test.");
  const long = alertExcerpt("word ".repeat(80), 40);
  assert.ok(long.length <= 40);
  assert.match(long, /word…$/);
  assert.equal(alertExcerpt(null), "");
});

test("a permission prompt asks for approval, anything else is a question", () => {
  assert.equal(attentionAsk("permission_prompt"), "approval");
  assert.equal(attentionAsk("elicitation_dialog"), "question");
});

test("a permission alert names the agent that asks, not the engine", () => {
  assert.equal(attentionExcerpt("Claude needs your permission to use Bash", "Atlas"), "Atlas needs your permission to use Bash");
  assert.equal(attentionExcerpt("Claude is waiting for your input", ""), "Claude is waiting for your input");
  assert.equal(attentionExcerpt("Claudette asked", "Atlas"), "Claudette asked");
});
