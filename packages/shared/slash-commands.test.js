// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { isSlashCommand, slashSuggestions } from "./slash-commands.js";

test("suggestions filtered by prefix and closed after the space", () => {
  assert.equal(slashSuggestions("claude", "/b")[0].name, "/btw");
  assert.ok(slashSuggestions("claude", "/").length > 10);
  assert.deepEqual(slashSuggestions("claude", "/btw question"), []);
  assert.deepEqual(slashSuggestions("gemini", "/"), []);
  assert.equal(slashSuggestions("codex", "/qu")[0].name, "/quit");
});

test("command recognized only at the start of the message, on one line", () => {
  assert.ok(isSlashCommand("/btw tu fais quoi ?"));
  assert.ok(isSlashCommand("/exit"));
  assert.ok(!isSlashCommand("regarde /tmp"));
  assert.ok(!isSlashCommand("/home/user/a.txt"));
  assert.ok(!isSlashCommand("/btw a\nb"));
});

test("Antigravity agents get their own slash command menu", async () => {
  const { slashSuggestions } = await import("./slash-commands.js");
  const names = slashSuggestions("antigravity", "/").map((item) => item.name);
  assert.ok(names.includes("/model") && names.includes("/compact") && names.includes("/goal"));
  assert.deepEqual(slashSuggestions("antigravity", "/mo").map((item) => item.name), ["/model"]);
});
