// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { transcriptEntries, clearConversationCache } from "../apps/server/agent-conversation.js";

const line = (role, text) => `${JSON.stringify({ type: role, timestamp: new Date().toISOString(), message: { role, content: [{ type: "text", text }] } })}\n`;

test("transcriptEntries reads only appended lines and waits for a complete line", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-conv-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "s.jsonl");
  await fs.writeFile(file, line("user", "Bonjour") + line("assistant", "Salut"));
  clearConversationCache();
  const first = await transcriptEntries(file, "claude", {});
  assert.equal(first.length, 2);
  const partial = line("assistant", "Suite");
  await fs.appendFile(file, partial.slice(0, 20));
  assert.equal((await transcriptEntries(file, "claude", {})).length, 2);
  await fs.appendFile(file, partial.slice(20));
  const after = await transcriptEntries(file, "claude", {});
  assert.equal(after.length, 3);
  assert.equal(after.at(-1).text, "Suite");
});
