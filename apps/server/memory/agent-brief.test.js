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
const DAY = 24 * 60 * 60 * 1000;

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

test("the budget of each level is respected at launch and after a compaction, however much there is to say", async (t) => {
  for (const { id: level, budgets } of MEMORY_LEVELS) {
    const { agent, facts, memory, told } = await fixture(t, { level });
    for (let index = 0; index < 50; index += 1) await facts.set("project", { key: `topic${index}.state`, text: `Subject${index} ${`word${index} `.repeat(40)}`.slice(0, 390), kind: index % 5 ? "decision" : "constraint" }, agent);
    for (let index = 0; index < 12; index += 1) await memory.writeNotes(id, { text: `Note ${index} ${"detail ".repeat(200)}`, append: true });
    await memory.checkpoint(id, { assistant: "codex", text: "reply ".repeat(2000) });
    await memory.setWork(id, { objective: "o".repeat(600), doing: "d".repeat(600), next: "n".repeat(600) });
    const launch = (await told()).length;
    assert.ok(launch <= budgets.launch * 4 + 1, `${level}: ${launch} characters at launch`);
    assert.ok((await memory.brief(id, undefined, { moment: "refresh" })).length <= budgets.refresh * 4 + 1, `${level}: after a compaction`);
  }
});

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

test("the latest version comes back even when several were saved in the same millisecond", async (t) => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const { memory, told } = await fixture(t);
  for (let index = 1; index <= 8; index += 1) await memory.writeNotes(id, { text: `Note ${index}.`, append: true });
  await fs.writeFile(memory.location(id).stateFile, "{");
  assert.match(await told(), /Note 7\./);
});

test("a memory that cannot be read at all still lets the agent start", async (t) => {
  const { memory, told } = await fixture(t);
  await fs.mkdir(memory.location(id).stateFile, { recursive: true });
  assert.match(await told(), /the shared memory could not be read/);
});

test("every agent of the project gets its facts; an expired state or an unproven fact is not told as true", async (t) => {
  let time = Date.now();
  const gone = new Set();
  const { agent, facts, told } = await fixture(t, { now: () => time, checkEvidence: async () => gone });
  await facts.set("project", { key: "deploy.rule", text: "Never deploy without approval", kind: "constraint", commit: "abcdef1" }, agent);
  await facts.set("project", { key: "release.live", text: "Version 0.363 is live", kind: "state" }, agent);
  const { fact } = await facts.set("project", { key: "db.engine", text: "Data is kept in JSON files", kind: "decision", commit: "1234567" }, agent);
  assert.match(await told(), /Version 0\.363 is live/);
  time += 8 * DAY;
  gone.add(fact.id);
  const later = await told();
  assert.doesNotMatch(later, /0\.363 is live|JSON files/);
  assert.match(later, /Never deploy without approval/);
  assert.match(later, /2 expired or unproven/);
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

test("without a project, notes never cross from one owner to another in the same folder", async (t) => {
  const { memory, sessions, told } = await fixture(t, { metadata: { projectId: null } });
  sessions["noyau-agent-sam"] = { ...sessions[id], agentId: "noyau-agent-sam", profileId: "sam" };
  await memory.writeNotes("noyau-agent-sam", { text: "Sam keeps this" });
  assert.doesNotMatch(await told(), /Sam keeps this/);
});

test("what is left out can be searched and read back, piece by piece", async (t) => {
  const { memory, told } = await fixture(t, { level: "saver" });
  await memory.writeNotes(id, { text: `The zebra server ${"runs quietly ".repeat(900)}END OF NOTE`, append: true });
  for (let index = 0; index < 5; index += 1) await memory.writeNotes(id, { text: `Filler ${index} ${"text ".repeat(300)}`, append: true });
  assert.doesNotMatch(await told(), /zebra/);
  const [found] = await memory.search(id, "zebra");
  assert.equal(found.source, "note");
  let from = 0;
  let text = "";
  for (let step = 0; step < 20; step += 1) {
    const part = (await memory.recall(id, found.id, undefined, { from })).text;
    text += part;
    const next = /--from (\d+)\]$/.exec(part)?.[1];
    if (!next) break;
    from = Number(next);
  }
  assert.match(text, /END OF NOTE$/);
  await assert.rejects(memory.recall(id, "note-0000000000000000"), { publicCode: "memory-item-not-found" });
});

test("after a compaction the agent reads its memory as it is now, not as it was at launch", async (t) => {
  const { memory } = await fixture(t);
  await memory.setWork(id, { doing: "writing the tests", next: "the interface" });
  const text = await memory.refreshed(id);
  assert.match(text, /just compacted/);
  assert.match(text, /Doing: writing the tests/);
  await assert.rejects(memory.setWork(id, { nothing: "x" }), { publicCode: "memory-work-empty" });
});

test("the rollback setting gives back the former excerpt", async (t) => {
  const { memory, told } = await fixture(t, { isLegacy: () => true });
  await memory.writeNotes(id, { text: "An old note" });
  assert.match(await told(), /An old note[\s\S]*\[Excerpt only; use the memory read command/);
});
