// SPDX-License-Identifier: AGPL-3.0-only
// Finding and reading what the launch excerpt left out: facts, notes, handed-over messages, notes of the project's other agents.
import { publicError } from "../http-error.js";
import { activeNotes } from "../memory-notes.js";
import { charsOf, fitText } from "./context-blocks.js";
import { searchByWords } from "./fact-search.js";
import { HANDOVER_ID } from "./handover-current.js";
import { listHandovers, readHandover } from "./handover-store.js";

const RESULTS = 12;
const SNIPPET_CHARS = 280;
// At equal relevance a checked fact comes before a loose note.
const FACT_WEIGHT = 1.5;
const MESSAGE_ID = /^[a-f0-9]{6}\.\d+$/;

/** reader: the profile the answer is for; private facts of anyone else stay out. */
export async function searchMemory(memory, sessionId, query, metadata, { reader = metadata?.profileId || null } = {}) {
  if (!String(query || "").trim()) throw publicError("memory-search-empty", "Say what to search for.");
  const state = await memory.read(sessionId, metadata);
  const { projectId } = state.scope;
  const facts = memory.facts && projectId ? (await memory.facts.search(projectId, query, reader)).map(({ item, score }) => ({ score: score * FACT_WEIGHT, id: item.id, source: `fact ${item.key}`, status: item.status, at: item.verifiedAt, text: item.text })) : [];
  const note = (record, status) => ({ id: record.id, source: "note", status, at: record.createdAt, text: record.text });
  const notes = [...activeNotes(state).map((record) => note(record, "active")), ...(state.archivedNotes || []).map((record) => note(record, "archived"))];
  const handover = state.snapshot ? [{ id: HANDOVER_ID, source: "handover", status: "conversation", at: state.snapshotAt, text: state.snapshot }] : [];
  const messages = (await listHandovers(memory.location(sessionId, metadata).directory))
    .flatMap((packet) => packet.messages.map((message) => ({ id: `${packet.id}.${message.n}`, source: message.direction !== "in" ? "reply" : message.kind === "incident" ? "Noyau" : "request", status: "conversation", at: message.at, text: message.text })));
  const team = (await memory.team.entries(state.scope)).filter((entry) => entry.agentId !== state.agentId)
    .flatMap((entry) => entry.records.map((record) => ({ id: `${entry.agentId}~${record.id}`, source: `note of ${entry.agentId}`, status: "not verified", at: record.createdAt || new Date(entry.at).toISOString(), text: record.text })));
  const found = searchByWords(query, [...notes, ...handover, ...messages, ...team]).map(({ item, score }) => ({ ...item, score }));
  return [...facts, ...found].sort((a, b) => b.score - a.score).slice(0, RESULTS)
    .map(({ score: _score, text, ...item }) => ({ ...item, text: fitText(text, SNIPPET_CHARS, { note: (omitted) => `[… ${omitted} more: recall ${item.id}]` }) }));
}

function factText(fact) {
  const { source } = fact;
  const details = [fact.kind, fact.status, `by ${source.agent || "a person"} on ${fact.createdAt.slice(0, 10)}`, source.commit && `commit ${source.commit}`, source.files?.length && `files ${source.files.join(", ")}`, fact.supersededBy && `replaced by ${fact.supersededBy}`];
  return `[${fact.key}] ${fact.text}\n(${details.filter(Boolean).join(", ")})`;
}

async function itemText(memory, sessionId, id, metadata, reader) {
  const state = await memory.read(sessionId, metadata);
  if (id === HANDOVER_ID) return state.snapshot || null;
  if (id.startsWith("f_")) {
    const fact = memory.facts && state.scope.projectId ? await memory.facts.get(state.scope.projectId, id, reader) : null;
    return fact ? factText(fact) : null;
  }
  if (id.includes("~")) {
    const [agentId, note] = id.split("~");
    return (await memory.team.entries(state.scope)).filter((entry) => entry.agentId === agentId).flatMap((entry) => entry.records).find((record) => record.id === note)?.text ?? null;
  }
  if (MESSAGE_ID.test(id)) {
    const [packet, number] = id.split(".");
    return (await readHandover(memory.location(sessionId, metadata).directory, packet))?.messages.find((message) => message.n === Number(number))?.text ?? null;
  }
  return [...activeNotes(state), ...(state.archivedNotes || [])].find((record) => record.id === id)?.text ?? null;
}

/** One item by its identifier, from character `from` on when it was too long for one answer. */
export async function recallItem(memory, sessionId, id, metadata, { from = 0, reader = metadata?.profileId || null } = {}) {
  const name = String(id || "");
  const text = await itemText(memory, sessionId, name, metadata, reader);
  if (text === null) throw publicError("memory-item-not-found", "Memory item not found.", 404);
  const start = Math.min(Math.max(0, Math.trunc(Number(from)) || 0), text.length);
  const full = text.trimEnd();
  return { id: name, text: fitText(full.slice(start), charsOf(memory.budgets().recall), { note: (omitted) => `[… ${omitted} more characters: recall ${name} --from ${full.length - omitted}]` }) };
}
