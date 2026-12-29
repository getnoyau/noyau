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
const DAY = 24 * 60 * 60 * 1000;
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

test("an agent's log archives itself, is still found by the search, and the agent is told to use its work card", async (t) => {
  const { memory, texts, write } = await fixture(t);
  assert.equal((await write("Exports need the French number format.")).hint, undefined);
  assert.match((await write("2026-12-28: feat/tidy pushed, walrus review next.")).hint, /memory self work/);
  await write("2026-12-28: feat/tidy merged.");
  assert.deepEqual(await texts(), ["Exports need the French number format.", "2026-12-28: feat/tidy merged."]);
  assert.deepEqual(await texts("archived"), ["2026-12-28: feat/tidy pushed, walrus review next."]);
  const [found] = await memory.search(id, "walrus");
  assert.equal(found.status, "archived");
  assert.match((await memory.recall(id, found.id)).text, /walrus review/);
});

test("the background pass archives old lines of every agent, never a person's or a pinned one", async (t) => {
  const { age, communication, memory, texts, write } = await fixture(t);
  await write("01/12 : lot 1 envoyé par une personne.", { author: null, isPerson: true });
  await write("01/12 : lot 2 envoyé.");
  await write("01/12 : lot 3 envoyé.");
  await write("01/12 : jamais de mise en ligne le vendredi.");
  await write("01/12 : lot 4 envoyé.");
  const { active, revision } = await memory.listNotes(id);
  await assert.rejects(communication.mutateMemoryNote(id, active[1].id, { action: "pin", revision }, owner), { publicCode: "person-only" });
  await communication.mutateMemoryNote(id, active[1].id, { action: "pin", revision, isPerson: true }, owner);
  await age(40 * DAY);
  assert.equal(await memory.archiveOutdatedAll(), 1);
  assert.deepEqual(await texts("archived"), ["01/12 : lot 3 envoyé."]);
  assert.equal(await memory.archiveOutdatedAll(), 0, "a second pass finds nothing");
  assert.equal((await texts()).length, 4);
});

test("a person who saves the whole text keeps their own lines, and the agent's keep their author", async (t) => {
  const { age, memory, texts, write } = await fixture(t);
  await write("01/12 : lot 1 envoyé.\n\nDétail du lot 1.");
  await write("01/12 : lot 2 envoyé.");
  const { notes } = await memory.read(id);
  await memory.writeNotes(id, { text: `01/12 : ajouté à la main, livré.\n\n${notes}`, isPerson: true });
  const { active } = await memory.listNotes(id);
  assert.deepEqual(active.map((note) => [note.author || null, Boolean(note.isKept)]), [[null, true], ["Atlas", false], ["Atlas", false]]);
  await age(40 * DAY);
  await memory.archiveOutdatedAll();
  assert.deepEqual(await texts(), ["01/12 : ajouté à la main, livré.", "01/12 : lot 2 envoyé."]);
});

test("Tidy up shows its list, archives only that list, and the undo puts every note back in its place", async (t) => {
  const { communication, memory, texts, write } = await fixture(t, { shared: true });
  for (const text of ["28/12 : lot 1 envoyé.", "Exports need the French number format.", "28/12 : lot 2 envoyé."]) await write(text);
  const before = await memory.read(id);
  const shown = await communication.tidyMemory(id, null, owner);
  assert.deepEqual(shown.notes.map((note) => note.text), ["28/12 : lot 1 envoyé.", "28/12 : lot 2 envoyé."]);
  assert.equal((await memory.read(id)).revision, before.revision, "looking changes nothing");
  const ids = shown.notes.map((note) => note.id);
  const fact = before.noteRecords[1].id;
  await assert.rejects(communication.tidyMemory(id, { ids: [fact], revision: shown.revision }, owner), { publicCode: "memory-note-not-found" });
  await assert.rejects(communication.tidyMemory(id, { ids, revision: shown.revision - 1 }, owner), { publicCode: "memory-revision-conflict" });
  await assert.rejects(communication.tidyMemory(id, { ids, revision: shown.revision }, { profileId: "visitor" }), (error) => error.statusCode === 403);
  const { revision } = await communication.tidyMemory(id, { ids, revision: shown.revision }, owner);
  assert.deepEqual(await texts(), ["Exports need the French number format."]);
  const undone = await communication.tidyMemory(id, { ids, revision, isUndo: true }, owner);
  assert.equal(undone.notes, before.notes);
  assert.deepEqual(await texts("archived"), []);
  assert.deepEqual((await communication.tidyMemory(id, null, owner)).notes, [], "what a person brought back stays");
});

test("a full memory never pushes out a person's note, and the archive never loses one", async (t) => {
  const { memory, texts, write } = await fixture(t);
  await write(`Written by hand. ${"x".repeat(9_000)}`, { author: null, isPerson: true });
  await memory.update(id, undefined, () => ({ archivedNotes: Array.from({ length: 600 }, (_, index) => ({ id: `note-${String(index).padStart(16, "0")}`, text: `old ${index}` })) }));
  for (const name of ["one", "two", "three"]) await write(`Fact ${name}. ${"y".repeat(9_000)}`);
  assert.deepEqual((await texts()).map((text) => text.split(".")[0]), ["Written by hand", "Fact two", "Fact three"]);
  assert.equal((await texts("archived")).length, 601);
});

test("compaction rewrites the agent's notes and leaves a person's as they are", async (t) => {
  const { communication, memory, texts, write } = await fixture(t);
  await write("Never on a Friday.", { author: null, isPerson: true });
  await write(`Long fact. ${"detail ".repeat(400)}`);
  let received = "";
  memory.compactor = async (notes) => { received = notes; return "Short summary of the long fact. ".repeat(20); };
  assert.equal((await communication.compactMemory(id, owner)).compacted, true);
  assert.doesNotMatch(received, /Friday/);
  assert.equal((await texts()).at(-1), "Never on a Friday.");
});

test("going back to a version keeps what was archived since", async (t) => {
  const { communication, memory, texts, write } = await fixture(t);
  await write("Fact one.");
  await write("Fact two.");
  const [version] = await memory.history(id);
  await write("Fact three.");
  const { active, revision } = await memory.listNotes(id);
  const archived = await memory.mutateNote(id, { id: active[2].id, action: "archive", revision });
  await communication.restoreMemory(id, version.id, { ...owner, revision: archived.revision });
  assert.deepEqual([await texts(), await texts("archived")], [["Fact one."], ["Fact three."]]);
});

const handover = (at, over = {}) => ({ snapshot: "[user] Paint the walrus blue.", snapshotAssistant: "codex", snapshotAt: at, ...over });
const excerpt = async (memory) => (await memory.prepare(id, memory.store.get(id))).instructions;

test("a handover is told only while it is the end of the previous conversation, then the search still finds it", async (t) => {
  const { communication, memory, metadata } = await fixture(t);
  await memory.update(id, metadata, () => handover(ago(60_000)));
  assert.match(await excerpt(memory), /End of the previous conversation[\s\S]*walrus/);
  assert.match((await communication.readMemory(id, owner)).text, /Latest handover[\s\S]*walrus/);
  await memory.checkpoint(id, { assistant: "codex", text: "The boat is ready." });
  const told = await excerpt(memory);
  assert.match(told, /Last reply saved[\s\S]*The boat is ready/);
  assert.doesNotMatch(told, /walrus/);
  const full = (await communication.readMemory(id, owner)).text;
  assert.doesNotMatch(full, /walrus/);
  assert.match(full, /An older handover \(codex, .*recall handover/);
  const [found] = await memory.search(id, "walrus");
  assert.equal(found.id, "handover");
  assert.match((await memory.recall(id, "handover")).text, /Paint the walrus blue/);
});

test("without any saved reply, a handover is told for a day, counted from the restore of an archived agent", async (t) => {
  const old = handover(ago(2 * DAY), { snapshotAssistant: "antigravity" });
  const running = await fixture(t);
  await running.memory.update(id, running.metadata, () => old);
  assert.doesNotMatch(await excerpt(running.memory), /walrus/);
  const restored = await fixture(t, { restoredAt: ago(60_000) });
  await restored.memory.update(id, restored.metadata, () => old);
  assert.match(await excerpt(restored.memory), /walrus/);
});

test("a handover of another engine is told rather than an older reply", async (t) => {
  const { memory, metadata } = await fixture(t);
  await memory.checkpoint(id, { assistant: "claude", text: "Old reply." });
  await memory.update(id, metadata, () => handover(new Date(Date.now() + 1000).toISOString(), { snapshotAssistant: "antigravity" }));
  const told = await excerpt(memory);
  assert.match(told, /walrus/);
  assert.doesNotMatch(told, /Old reply/);
});
