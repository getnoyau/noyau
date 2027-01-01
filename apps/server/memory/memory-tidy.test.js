// SPDX-License-Identifier: AGPL-3.0-only
// Notes that archive themselves, what a person keeps, and the handover that stops being the end of the conversation.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentMemoryService } from "../agent-memory.js";
import { AgentCommunicationService } from "../agent-tools.js";

const id = "noyau-agent-atlas";
const owner = { profileId: "alex" };
const ago = (ms) => new Date(Date.now() - ms).toISOString();

async function fixture(t, over = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-tidy-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const sessions = { [id]: { agentId: id, name: "Atlas", cwd: directory, assistant: "codex", projectId: "project", profileId: "alex", ...over } };
  const store = { get: (key) => sessions[key], all: () => sessions };
  const memory = new AgentMemoryService({ root: path.join(directory, "memory"), claudeRoot: path.join(directory, "none"), store, script: "/noyau/scripts/noyau-agent.mjs" });
  const communication = new AgentCommunicationService({ store, memory, tmux: { list: async () => [{ ...sessions[id], id, managed: true }] } });
  const write = (text, options = {}) => communication.writeMemory(id, { text, append: true, author: "Atlas", ...options }, owner);
  const texts = async (list = "active") => (await memory.listNotes(id))[list].map((note) => note.text);
  // Every note becomes this old.
  const age = (ms) => memory.update(id, sessions[id], (state) => ({ noteRecords: state.noteRecords.map((note) => ({ ...note, createdAt: ago(ms) })) }));
  return { age, communication, memory, metadata: sessions[id], texts, write };
}

test("a full memory never pushes out a person's note, and the archive never loses one", async (t) => {
  const { memory, texts, write } = await fixture(t);
  await write(`Written by hand. ${"x".repeat(9_000)}`, { author: null, isPerson: true });
  await memory.update(id, undefined, () => ({ archivedNotes: Array.from({ length: 600 }, (_, index) => ({ id: `note-${String(index).padStart(16, "0")}`, text: `old ${index}` })) }));
  for (const name of ["one", "two", "three"]) await write(`Fact ${name}. ${"y".repeat(9_000)}`);
  assert.deepEqual((await texts()).map((text) => text.split(".")[0]), ["Written by hand", "Fact two", "Fact three"]);
  assert.equal((await texts("archived")).length, 601);
});
