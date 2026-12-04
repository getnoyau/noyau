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

test("simultaneous readers share one directory read and the last list stays available", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "subagents-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const transcript = path.join(root, "parent.jsonl");
  const directory = path.join(root, "parent", "subagents");
  await fs.mkdir(directory, { recursive: true });
  const line = (text) => `${JSON.stringify({ type: "user", timestamp: "2026-12-03T10:00:00Z", message: { content: text } })}\n`;
  for (let index = 0; index < 20; index += 1) await fs.writeFile(path.join(directory, `agent-a${index}.jsonl`), line(`tâche ${index}`));
  const reader = new SubagentReader();
  assert.equal(reader.known(transcript), null);
  const [first, second] = [reader.list(transcript), reader.list(transcript)];
  assert.equal(first, second, "a second caller joins the read in progress");
  const list = await first;
  assert.equal(list.length, 20);
  assert.deepEqual(reader.known(transcript), list);
  assert.notEqual(reader.list(transcript), first, "a finished read is not reused for the next call");
});
