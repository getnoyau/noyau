// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EngineCatalog, claudeModelsFrom, currentSelection, matchModel, transcriptTurn } from "./engine-catalog.js";
import { launchPlan } from "./agent-restrictions.js";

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

const families = claudeModelsFrom("claude-opus-5-6 claude-sonnet-5-6 claude-haiku-5-5 claude-fable-5-2 ");
const opusDefault = { label: "opus", effort: null };
const turn = (model, at = "2026-01-02T10:00:00Z") => ({ model, at: Date.parse(at) });

test("an agent with an empty record shows the model its launch really passes", () => {
  // Switched from Antigravity: nothing kept as model, the other engine's effort left behind, the level decides.
  const session = { assistant: "claude", model: null, switchedFrom: "antigravity", engineEffort: { engine: "antigravity", level: "medium" }, autonomy: { enabled: true, level: "normal" } };
  assert.equal(launchPlan({ assistant: "claude", model: session.model, autonomy: session.autonomy }).model, "sonnet");
  for (const last of [null, turn("claude-sonnet-5-6")]) {
    const selection = currentSelection(families, session, "claude", opusDefault, last);
    assert.equal(selection.model, "claude-sonnet-5-6");
    assert.equal(selection.label, "Sonnet 5.6");
    assert.equal(selection.effort, null);
    assert.equal(selection.differs, false);
  }
  assert.equal(currentSelection(families, { assistant: "claude", model: null, restrictions: { engines: ["claude"], models: { claude: ["sonnet"] } } }, "claude", opusDefault).label, "Sonnet 5.6");
});

test("switched from Codex with nothing kept: the last turn names the model, Default only when nothing is known", () => {
  const session = { assistant: "claude", model: null, switchedFrom: "codex" };
  const known = currentSelection(families, session, "claude", { label: null }, turn("claude-sonnet-5-6"));
  assert.deepEqual([known.model, known.label, known.differs], [null, "Sonnet 5.6", false]);
  assert.equal(currentSelection(families, session, "claude", { label: null }).label, null);
});

test("a model changed with /model in the terminal is shown, marked as not the one kept", () => {
  const session = { assistant: "claude", model: "claude-opus-5-6", modelSince: "2026-01-02T09:00:00Z" };
  const changed = currentSelection(families, session, "claude", opusDefault, turn("claude-sonnet-5-6"));
  assert.deepEqual([changed.model, changed.label, changed.differs, changed.chosenLabel], ["claude-opus-5-6", "Sonnet 5.6", true, "Opus 5.6"]);
  // A turn older than the last choice or launch says nothing about the model now.
  const before = currentSelection(families, session, "claude", opusDefault, turn("claude-sonnet-5-6", "2026-01-02T08:00:00Z"));
  assert.deepEqual([before.label, before.differs], ["Opus 5.6", false]);
});

test("the last turn is the agent's own reply, not a sub-agent's nor a quoted name", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-turn-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "thread.jsonl");
  const line = (value) => `${JSON.stringify(value)}\n`;
  const reply = (model, timestamp, extra = {}) => line({ type: "assistant", timestamp, ...extra, message: { model, content: [] } });
  await fs.writeFile(file, reply("claude-sonnet-5-6", "2026-01-02T10:00:00Z")
    + reply("claude-haiku-5-5", "2026-01-02T10:01:00Z", { isSidechain: true })
    + reply("<synthetic>", "2026-01-02T10:02:00Z")
    + line({ type: "user", message: { content: '"model":"claude-opus-5-6"' } }));
  assert.deepEqual(await transcriptTurn(file), turn("claude-sonnet-5-6"));
  assert.equal(await transcriptTurn(path.join(dir, "absent")), null);
});
