// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SubagentReader } from "./subagents.js";

test("a finished subagent whose last line is a huge attachment is not running", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "subagents-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const transcript = path.join(root, "parent.jsonl");
  const directory = path.join(root, "parent", "subagents");
  await fs.mkdir(directory, { recursive: true });
  const lines = [
    { type: "user", timestamp: "2026-11-30T17:50:00Z", message: { content: "Relis le brouillon" } },
    { type: "assistant", message: { stop_reason: "end_turn", content: [{ type: "text", text: "Fini." }] } },
    { type: "attachment", attachment: { content: "x".repeat(200_000) } },
  ];
  await fs.writeFile(path.join(directory, "agent-a1.jsonl"), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  const [summary] = await new SubagentReader().list(transcript);
  assert.equal(summary.running, false);
  assert.equal(summary.lastText, "Fini.");
});
