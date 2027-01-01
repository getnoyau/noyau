// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentMemoryService, redactMemory } from "./agent-memory.js";
import { AgentCommunicationService } from "./agent-tools.js";
import { SessionStore } from "./session-store.js";

const id = "noyau-agent-memory-beef";
const alias = "noyau-claude-memory-beef";

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-memory-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SessionStore(path.join(directory, "sessions.json"));
  const metadata = { agentId: id, agentAliases: [alias], name: "Test", cwd: directory, assistant: "claude", projectId: "project-one", profileId: "owner" };
  await store.set(id, metadata);
  const options = { root: path.join(directory, "memory"), claudeRoot: path.join(directory, "claude"), store, script: "/noyau/scripts/noyau-agent.mjs" };
  const memory = new AgentMemoryService(options);
  const tmux = { list: async () => [{ ...store.get(id), id, managed: true, activityAt: "2026-10-27T10:00:00Z" }] };
  const communication = new AgentCommunicationService({ store, tmux, memory });
  return { directory, store, metadata, options, memory, communication };
}

test("durable notes survive engine changes, service reload and runtime replacement", async (t) => {
  const { memory, store, metadata, options, communication } = await fixture(t);
  await communication.writeMemory(alias, { text: "Production interdite sans validation." }, { profileId: "owner" });
  for (const assistant of ["codex", "antigravity", "claude"]) {
    await store.set(id, { ...metadata, assistant });
    assert.match((await memory.prepare(id, store.get(id))).instructions, /Production interdite sans validation/);
    assert.match((await communication.readMemory(alias, { profileId: "owner" })).notes, /Production interdite/);
  }
  const fresh = new AgentMemoryService(options);
  assert.equal((await fresh.read(id)).notes, "Production interdite sans validation.");
  await store.set("noyau-agent-restored-abcd", { ...metadata, assistant: "codex" });
  assert.equal((await fresh.read("noyau-agent-restored-abcd")).notes, "Production interdite sans validation.");
});

test("the rule on sharing work reaches every engine, and is one line for an agent alone in its project", async (t) => {
  const { memory, store, metadata } = await fixture(t);
  const other = "noyau-agent-other-abcd";
  const ruleFor = async (assistant) => (await memory.prepare(id, { ...metadata, assistant })).instructions;
  const isShared = /An agent already has the subject open/;
  // Neither a terminal, an archived agent, another project's agent nor this agent's own former session is someone to share with.
  for (const entry of [{ assistant: "shell" }, { archived: true }, { projectId: "project-two" }, { agentId: id }]) {
    await store.set(other, { ...metadata, agentId: other, ...entry });
    const text = await ruleFor("claude");
    assert.match(text, /by default one agent, one branch/);
    assert.doesNotMatch(text, isShared);
  }
  await store.set(other, { ...metadata, agentId: other });
  for (const assistant of ["claude", "codex", "antigravity", "opencode"]) assert.match(await ruleFor(assistant), isShared);
  assert.doesNotMatch((await memory.prepare(id, { ...metadata, projectId: null })).instructions, isShared);
});

test("memory is isolated by agent, project, workspace and owner profile", async (t) => {
  const { memory, store, metadata } = await fixture(t);
  await memory.writeNotes(id, { text: "private state" });
  const other = "noyau-agent-other-abcd";
  await store.set(other, { ...metadata, agentId: other });
  assert.equal((await memory.read(other)).notes, "");
  for (const scope of [{ projectId: "project-two" }, { cwd: path.dirname(metadata.cwd) }, { profileId: "other" }]) {
    assert.equal((await memory.read(id, { ...metadata, ...scope })).notes, "");
  }
  await assert.rejects(memory.read(id, { ...metadata, agentId: "../outside" }), { publicCode: "memory-id-invalid" });
});

test("concurrent appends are serialized and stale edits cannot erase newer notes", async (t) => {
  const { memory } = await fixture(t);
  await Promise.all(Array.from({ length: 15 }, (_, index) => memory.writeNotes(id, { text: `decision-${index}`, append: true })));
  const state = await memory.read(id);
  assert.equal(state.revision, 15);
  for (let index = 0; index < 15; index++) assert.ok(state.notes.includes(`decision-${index}`));
  await assert.rejects(memory.writeNotes(id, { text: "overwrite", revision: 1 }), { publicCode: "memory-revision-conflict" });
  await assert.rejects(memory.writeNotes(id, { text: "", append: true }), { publicCode: "memory-note-empty" });
  await assert.rejects(memory.writeNotes(id, { text: "x".repeat(32_001) }), { publicCode: "memory-notes-limit" });
  assert.equal((await memory.read(id)).notes, state.notes);
});

test("obvious credentials are redacted in memory notes, imports and checkpoints", async (t) => {
  const { memory } = await fixture(t);
  const fake = "sk-" + "a".repeat(30);
  assert.doesNotMatch(redactMemory(`key ${fake} password=hunter2`), /hunter2|sk-/);
  await memory.writeNotes(id, { text: `Use API_KEY=${fake}` });
  await memory.checkpoint(id, { assistant: "codex", text: `-----BEGIN ${"PRIVATE"} KEY-----\nnot-a-real-key\n-----END ${"PRIVATE"} KEY-----` });
  const state = await memory.read(id);
  assert.doesNotMatch(JSON.stringify(state), /not-a-real-key|sk-/);
  assert.match(state.notes, /REDACTED/);
});
