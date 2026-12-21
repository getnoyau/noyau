// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EngineCatalog, matchModel } from "./engine-catalog.js";

const claude = [{ id: "claude-opus-5-5", family: "opus", label: "Opus 5.5", efforts: ["low", "high"] }];
const antigravity = [{ id: "gemini-4-argon", label: "Gemini 4 Argon", efforts: ["low", "high"], composed: true }];

test("matchModel keeps real models and refuses invented ones", () => {
  assert.equal(matchModel("claude", claude, "claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(matchModel("claude", claude, "claude-opus-5-5[1m]"), "claude-opus-5-5[1m]");
  assert.equal(matchModel("claude", claude, "Opus 5.5"), "claude-opus-5-5");
  assert.equal(matchModel("claude", claude, "sonnet"), "sonnet", "Claude Code resolves its own aliases");
  assert.equal(matchModel("claude", claude, "claude-opus-4-7"), null);
  assert.equal(matchModel("antigravity", antigravity, "gemini-4-argon-high"), "gemini-4-argon-high");
  assert.equal(matchModel("antigravity", antigravity, "gemini-4-argon-max"), null, "an effort the model lacks");
  assert.equal(matchModel("codex", [], "gpt-6.3-astra"), null);
});

test("Claude models are read again only when the binary is replaced", async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-models-"));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const binary = path.join(home, "claude.exe");
  const time = new Date("2026-01-01T00:00:00Z");
  const install = async (content, mtime) => {
    await fs.writeFile(binary, content);
    await fs.utimes(binary, mtime, mtime);
  };
  let reads = 0;
  const run = async (command) => {
    if (command === "sh") return { stdout: `${binary}\n` };
    reads += 1;
    return { stdout: await fs.readFile(binary, "utf8") };
  };
  const catalog = new EngineCatalog({ home, run });
  const opus = async () => (await catalog.options("claude")).models.find((model) => model.family === "opus").id;

  await install("claude-opus-5-5 ", time);
  assert.equal(await opus(), "claude-opus-5-5");
  assert.equal(await opus(), "claude-opus-5-5");
  assert.equal(reads, 1, "same path, mtime and size");

  await install("claude-opus-5-6 ", new Date("2026-01-02T00:00:00Z"));
  assert.equal(await opus(), "claude-opus-5-6", "new mtime");
  assert.equal(reads, 2);

  await install("claude-opus-5-7 bigger ", new Date("2026-01-02T00:00:00Z"));
  assert.equal(await opus(), "claude-opus-5-7", "new size");
  assert.equal(reads, 3);
});
