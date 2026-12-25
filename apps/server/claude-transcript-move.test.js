// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyClaudeTranscript } from "./claude-transcript-move.js";

test("conversation and subagents follow the agent into another account directory", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "transcript-move-"));
  const source = path.join(root, "a", "projects", "-home-x", "id.jsonl");
  await fs.mkdir(path.join(root, "a", "projects", "-home-x", "id", "subagents"), { recursive: true });
  await fs.writeFile(source, "{\"a\":1}\n");
  await fs.writeFile(path.join(root, "a", "projects", "-home-x", "id", "subagents", "s.jsonl"), "x");
  const target = await copyClaudeTranscript(source, path.join(root, "b"));
  assert.equal(target, path.join(root, "b", "projects", "-home-x", "id.jsonl"));
  assert.equal(await fs.readFile(target, "utf8"), "{\"a\":1}\n");
  assert.equal(await fs.readFile(path.join(root, "b", "projects", "-home-x", "id", "subagents", "s.jsonl"), "utf8"), "x");
  assert.equal(await copyClaudeTranscript(target, path.join(root, "b")), target);
  assert.equal(await copyClaudeTranscript(path.join(root, "missing", "projects", "p", "z.jsonl"), path.join(root, "b")), null);
  await fs.rm(root, { recursive: true, force: true });
});

test("a copy between accounts never leaves the two account folders", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "transcript-move-links-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const other = path.join(root, "other.txt");
  await fs.writeFile(other, "x");
  const folder = (account) => path.join(root, account, "projects", "-home-x");
  const source = path.join(folder("a"), "id.jsonl");
  await fs.mkdir(path.join(folder("a"), "id", "subagents"), { recursive: true });
  await fs.writeFile(source, "a longer conversation\n");
  await fs.writeFile(path.join(folder("a"), "id", "subagents", "s.jsonl"), "subagent");

  await fs.mkdir(folder("b"), { recursive: true });
  await fs.symlink(other, path.join(folder("b"), "id.jsonl"));
  assert.equal(await copyClaudeTranscript(source, path.join(root, "b")), null, "linked file");

  await fs.mkdir(path.join(root, "c", "projects"), { recursive: true });
  await fs.mkdir(path.join(root, "elsewhere"));
  await fs.symlink(path.join(root, "elsewhere"), folder("c"));
  assert.equal(await copyClaudeTranscript(source, path.join(root, "c")), null, "linked folder");
  assert.deepEqual(await fs.readdir(path.join(root, "elsewhere")), []);

  await fs.mkdir(path.join(folder("d"), "id", "subagents"), { recursive: true });
  await fs.symlink(other, path.join(folder("d"), "id", "subagents", "s.jsonl"));
  assert.equal(await copyClaudeTranscript(source, path.join(root, "d")), path.join(folder("d"), "id.jsonl"));
  assert.equal(await fs.readFile(other, "utf8"), "x");
});
