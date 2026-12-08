// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { agentMessageChunks, escapeMarkdown, formatAgentText, splitText, TELEGRAM_MESSAGE_LIMIT } from "./telegram-format.js";

test("every MarkdownV2 reserved character is escaped", () => {
  assert.equal(escapeMarkdown("a_b*c[d]e(f)g~h`i>j#k+l-m=n|o{p}q.r!s\\t"), "a\\_b\\*c\\[d\\]e\\(f\\)g\\~h\\`i\\>j\\#k\\+l\\-m\\=n\\|o\\{p\\}q\\.r\\!s\\\\t");
});

test("agent text keeps code blocks and inline code, the rest is literal", () => {
  assert.equal(formatAgentText("Run `npm test`. Done!"), "Run `npm test`\\. Done\\!");
  assert.equal(formatAgentText("```js\nconst a = `x`;\n```"), "```\nconst a = \\`x\\`;\n```");
  // An unmatched backtick is a character, not the start of code.
  assert.equal(formatAgentText("it`s fine."), "it\\`s fine\\.");
});

test("long replies are split under 4096 characters once escaped, without losing text", () => {
  const line = "Step 1. Check the build (it takes a while) - then deploy!";
  const text = Array.from({ length: 300 }, (_, index) => `${index}: ${line}`).join("\n");
  const chunks = agentMessageChunks(text);
  assert.ok(chunks.length > 2);
  for (const chunk of chunks) assert.ok(chunk.length <= TELEGRAM_MESSAGE_LIMIT, `chunk of ${chunk.length}`);
  const raw = splitText(text, { measure: (value) => formatAgentText(value).length });
  assert.equal(raw.join("\n"), text);
});

test("a single huge line is cut at words, and a code block cut in two is closed and reopened", () => {
  const words = Array.from({ length: 2000 }, (_, index) => `word${index}`).join(" ");
  const parts = splitText(words);
  assert.ok(parts.every((part) => part.length <= TELEGRAM_MESSAGE_LIMIT));
  assert.equal(parts.join(" "), words);
  const code = `\`\`\`\n${Array.from({ length: 900 }, (_, index) => `line ${index}`).join("\n")}\n\`\`\``;
  const chunks = splitText(code);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) assert.equal((chunk.split("```").length - 1) % 2, 0, "each chunk has balanced fences");
});
