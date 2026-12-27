// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { composeModel, currentSelection, defaultModelEntry, parseAntigravityModels, parseCodexModels, transcriptTurn } from "../apps/server/engine-catalog.js";
import { compareVersions, EngineUpdates, parseVersion, processStartMs, startedBeforeInstall } from "../apps/server/engine-updates.js";
import { launchPlan } from "../apps/server/agent-restrictions.js";

test("groups Antigravity models by effort encoded in their id", () => {
  const models = parseAntigravityModels("Fetching available models...\ngemini-4-argon-high\tGemini 4 Argon (High)\ngemini-4-argon-low\tGemini 4 Argon (Low)\ngemini-4-argon-medium\tGemini 4 Argon (Medium)\ngpt-oss-120b-medium\tGPT-OSS 120B (Medium)\n");
  assert.deepEqual(models.map((model) => [model.id, model.label, model.efforts]), [["gemini-4-argon", "Gemini 4 Argon", ["low", "medium", "high"]], ["gpt-oss-120b", "GPT-OSS 120B", ["medium"]]]);
  assert.equal(composeModel(models[0], "high"), "gemini-4-argon-high");
  assert.deepEqual(currentSelection(models, { model: "gemini-4-argon-low" }, "antigravity"), { model: "gemini-4-argon", effort: "low", label: "Gemini 4 Argon", differs: false });
});

test("keeps only listed Codex models with their own effort levels", () => {
  const models = parseCodexModels(JSON.stringify({ models: [{ slug: "gpt-a", visibility: "list", display_name: "A", supported_reasoning_levels: [{ effort: "low" }, { effort: "ultra" }], default_reasoning_level: "low" }, { slug: "gpt-hidden", visibility: "hide" }] }));
  assert.deepEqual(models.map(({ id, label, efforts, defaultEffort }) => ({ id, label, efforts, defaultEffort })), [{ id: "gpt-a", label: "A", efforts: ["low", "ultra"], defaultEffort: "low" }]);
});

test("launch plan applies the effort only on the engine it was chosen for and never over autonomy", () => {
  const effort = { engine: "claude", level: "high" };
  assert.deepEqual(launchPlan({ assistant: "claude", effort }).args, ["--effort", "high"]);
  assert.deepEqual(launchPlan({ assistant: "codex", effort }).args, []);
  assert.deepEqual(launchPlan({ assistant: "codex", effort: { engine: "codex", level: "ultra" } }).args, ["-c", "model_reasoning_effort=ultra"]);
  assert.deepEqual(launchPlan({ assistant: "antigravity", effort: { engine: "antigravity", level: "high" } }).args, []);
  assert.deepEqual(launchPlan({ assistant: "claude", effort, autonomy: { enabled: true, level: "eco" } }).args, []);
});

test("compares versions and reads process start time", () => {
  assert.equal(compareVersions("0.166.0", "0.164.0"), 1);
  assert.equal(compareVersions("2.1.9", "2.1.10"), -1);
  assert.equal(parseVersion("codex-cli 0.164.0"), "0.164.0");
  const stat = `42 (a b) c) S ${Array.from({ length: 18 }, () => "0").join(" ")} 500 0`;
  assert.equal(processStartMs(stat, 1000), 1005000);
});

test("an agent launched in the same second as the install is not outdated", () => {
  assert.equal(startedBeforeInstall(1_000_000, 1_000_800), false);
  assert.equal(startedBeforeInstall(1_000_000, 1_001_000), false);
  assert.equal(startedBeforeInstall(1_000_000, 1_001_001), true);
  assert.equal(startedBeforeInstall(null, 1_001_001), false);
});

test("an update is proposed once and not again if the engine channel stays behind", async () => {
  let installed = "1.0.0";
  const calls = [];
  const run = async (_binary, args) => { calls.push(args[0]); if (args[0] === "update") installed = "1.0.1"; return { stdout: `tool ${installed}\n` }; };
  const updates = new EngineUpdates({ binaries: { codex: "/bin/codex" }, run, fetchLatest: async () => "1.0.2" });
  assert.equal((await updates.check("codex")).available, true);
  const result = await updates.install("codex");
  assert.equal(result.changed, true);
  assert.equal(result.available, false);
  assert.deepEqual(calls, ["--version", "update", "--version"]);
  assert.equal(updates.view("codex").updating, false);
});

test("a failed update reports the engine error", async () => {
  const run = async (_binary, args) => { if (args[0] === "update") throw Object.assign(new Error("fail"), { stderr: "permission refusée" }); return { stdout: "1.0.0" }; };
  const updates = new EngineUpdates({ binaries: { claude: "/bin/claude" }, run, fetchLatest: async () => "1.0.1" });
  await updates.check("claude");
  await assert.rejects(updates.install("claude"), /permission refusée/);
  assert.equal(updates.view("claude").error, "permission refusée");
});

test("reads the model Claude really used and matches a default by name", async (t) => {
  const os = await import("node:os"); const fs = await import("node:fs/promises"); const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "transcript-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "t.jsonl");
  const line = (model, extra = {}) => `${JSON.stringify({ type: "assistant", timestamp: "2026-12-27T10:00:00.000Z", message: { model }, ...extra })}\n`;
  await fs.writeFile(file, [
    line("claude-sonnet-5-5"), line("claude-opus-5-5"), line("<synthetic>"),
    // A sub-agent and a line that is not a reply do not say what the agent runs.
    line("claude-haiku-5-5", { isSidechain: true }), line("claude-fable-5-2", { type: "user" }),
  ].join(""));
  assert.deepEqual(await transcriptTurn(file), { model: "claude-opus-5-5", at: Date.parse("2026-12-27T10:00:00.000Z") });
  assert.equal(await transcriptTurn(path.join(dir, "absent.jsonl")), null);
  assert.equal(defaultModelEntry([{ id: "opus", label: "Opus 5.5" }, { id: "gpt-a", label: "A" }], { label: "Opus 5.5" }).id, "opus");
  assert.equal(defaultModelEntry([{ id: "opus", label: "Opus 5.5" }], { label: null }), null);
});

test("Codex models carry their characteristics", () => {
  const [model] = parseCodexModels(JSON.stringify({ models: [{ slug: "gpt-5.6-luna", visibility: "list", description: "Older fast and efficient model.", context_window: 272000 }] }));
  assert.equal(model.cost, 1);
  assert.equal(model.contextTokens, 272000);
  assert.match(model.note, /economical.*previous generation/);
});

test("Claude model list follows the installed CLI catalog", async () => {
  const { claudeModelsFrom, currentSelection } = await import("../apps/server/engine-catalog.js");
  const models = claudeModelsFrom("claude-fable-5-1\"x claude-fable-5-2\" claude-opus-4-20250514\" claude-opus-5-5\"");
  assert.deepEqual(models.slice(0, 2).map((m) => [m.id, m.label]), [["claude-fable-5-2", "Fable 5.2"], ["claude-opus-5-5", "Opus 5.5"]]);
  assert.equal(currentSelection(models, { model: "fable" }, "claude", {}).label, "Fable 5.2");
  assert.equal(claudeModelsFrom("").find((m) => m.family === "haiku").id, "haiku");
  assert.deepEqual(claudeModelsFrom("").map((m) => m.label), ["Fable 5.2", "Opus 5.6", "Sonnet 5.6", "Haiku 5.5"]);
});

test("two screens asking for the Claude models at once share one scan of the binary", async (t) => {
  const { EngineCatalog } = await import("../apps/server/engine-catalog.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-scan-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const binary = path.join(dir, "claude");
  await fs.writeFile(binary, "x");
  let scans = 0;
  const run = async (command) => {
    if (command !== "grep") return { stdout: `${binary}\n` };
    scans += 1;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    return { stdout: 'claude-opus-5-5"' };
  };
  const catalog = new EngineCatalog({ antigravityBinary: "agy", home: dir, run });
  const [first, second] = await Promise.all([catalog.claudeModels(), catalog.claudeModels()]);
  assert.equal(scans, 1);
  assert.deepEqual(first, second);
  assert.ok(first.some((model) => model.id === "claude-opus-5-5"));
  await catalog.claudeModels();
  assert.equal(scans, 1, "then answered from memory");
});
