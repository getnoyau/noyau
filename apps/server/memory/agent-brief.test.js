// SPDX-License-Identifier: AGPL-3.0-only
// What an agent reads at launch and after a compaction, on a real memory folder.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MEMORY_LEVELS } from "../../../packages/shared/memory-levels.js";
import { AgentMemoryService } from "../agent-memory.js";
import { ProjectFacts } from "./project-facts.js";

const id = "noyau-agent-atlas";

async function fixture(t, { level = "balanced", metadata: over = {}, now = () => Date.now(), checkEvidence, isLegacy = () => false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-brief-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sessions = { [id]: { agentId: id, name: "Atlas", cwd: directory, assistant: "codex", projectId: "project", profileId: "alex", ...over } };
  const store = { get: (key) => sessions[key], all: () => sessions };
  const facts = new ProjectFacts({ root: path.join(directory, "facts"), now, ...(checkEvidence ? { checkEvidence } : {}) });
  const budgets = () => MEMORY_LEVELS.find((item) => item.id === level).budgets;
  const memory = new AgentMemoryService({ root: path.join(directory, "memory"), claudeRoot: path.join(directory, "claude"), store, facts, budgets, isLegacy, script: "/noyau/scripts/noyau-agent.mjs" });
  const agent = { profileId: "alex", agentId: id, name: "Atlas", sessionId: id };
  const told = async (metadata = sessions[id]) => {
    const { instructions } = await memory.prepare(id, metadata);
    return instructions.split("<noyau_memory_data>\n").at(-1).split("\n</noyau_memory_data>")[0];
  };
  return { agent, facts, memory, sessions, told };
}

test("a damaged memory file never stops a launch: the notes come back from the backup and the agent is told", async (t) => {
  const { memory, told } = await fixture(t);
  await memory.writeNotes(id, { text: "Deploy only on Mondays." });
  await memory.writeNotes(id, { text: "Second note.", append: true });
  const { stateFile } = memory.location(id);
  await fs.writeFile(stateFile, '{"version":1,"notes":"Deploy on');
  const text = await told();
  assert.match(text, /WARNING: this memory file was damaged/);
  assert.match(text, /Deploy only on Mondays/);
  assert.equal((await fs.readdir(path.dirname(stateFile))).filter((name) => name.includes(".corrupt-")).length, 1);
  await memory.writeNotes(id, { text: "Checked.", append: true });
  assert.doesNotMatch(await told(), /WARNING/);
});

test("a private fact stays with its owner's agents, in the excerpt and in the search", async (t) => {
  const { agent, facts, memory, sessions, told } = await fixture(t);
  await facts.set("project", { key: "alex.habit", text: "Alex reviews on Fridays", visibility: "private" }, agent);
  assert.match(await told(), /reviews on Fridays/);
  sessions["noyau-agent-sam"] = { ...sessions[id], agentId: "noyau-agent-sam", profileId: "sam" };
  assert.doesNotMatch(await memory.brief("noyau-agent-sam"), /Fridays/);
  assert.equal((await memory.search("noyau-agent-sam", "Fridays")).length, 0);
  // Another member reading Alex's agent does not get Alex's private facts either.
  assert.doesNotMatch(await memory.brief(id, sessions[id], { reader: "sam" }), /Fridays/);
  assert.equal((await memory.search(id, "Fridays", sessions[id], { reader: "sam" })).length, 0);
});
