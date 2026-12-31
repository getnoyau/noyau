// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { extractClaudeMessages, HandoverService } from "./handover.js";

test("a message received while Claude works is read with the others, from a file or a text", async () => {
  const queued = (prompt, more = {}) => ({ type: "attachment", attachment: { type: "queued_command", prompt, commandMode: "prompt", origin: { kind: "human" }, ...more } });
  const text = [
    { type: "user", message: { content: "start" } },
    queued("and also this"),
    queued("<task-notification>done</task-notification>", { commandMode: "task-notification", origin: { kind: "task-notification" } }),
    { type: "attachment", attachment: { type: "hook_success" } },
    { type: "assistant", message: { content: [{ type: "text", text: "done" }] } },
  ].map((entry) => JSON.stringify(entry)).join("\n");
  const expected = [{ role: "user", text: "start" }, { role: "user", text: "and also this" }, { role: "assistant", text: "done" }];
  assert.deepEqual(extractClaudeMessages(text), expected);

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mid-turn-"));
  try {
    const file = path.join(dir, "thread.jsonl");
    await fs.writeFile(file, text);
    const service = Object.assign(Object.create(HandoverService.prototype), { claudeFile: async () => file });
    assert.deepEqual(await service.messages({ assistant: "claude" }), expected);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
