// SPDX-License-Identifier: AGPL-3.0-only
// The memory an agent reads at launch and after a compaction: what is still true and useful for its work, in a fixed budget,
// with the command to read the rest.
import { charsOf, fitText, packItems, packSections } from "./context-blocks.js";
import { factLine, isUsable, rankFacts } from "./project-facts.js";

// Largest share of the budget each section may take; what it leaves goes to the next ones.
const SHARE = { work: 0.25, facts: 0.45, notes: 0.5, progress: 0.25, reply: 0.3, claude: 0.3, team: 0.2 };
const NOTE_IDS_SHOWN = 6;
const WORK_FIELDS = [["objective", "Goal"], ["done", "Done"], ["doing", "Doing"], ["next", "Next"], ["blocked", "Blocked by"]];

export const WORK_KEYS = WORK_FIELDS.map(([key]) => key);

export function workText(work) {
  const lines = WORK_FIELDS.filter(([key]) => work?.[key]).map(([key, label]) => `${label}: ${work[key]}`);
  return lines.length ? `${lines.join("\n")}\n(updated ${String(work.at || "").slice(0, 10)})` : "";
}

function factsText(facts, topic, limit, command) {
  const usable = facts.filter(isUsable);
  const doubtful = facts.length - usable.length;
  const ranked = rankFacts(usable, topic).map((fact) => ({ fact, text: `${factLine(fact)}${fact.status === "unproven" ? " [its commit or file is gone: check]" : ""}` }));
  const isMarked = usable.some((fact) => fact.doubt && fact.kind !== "constraint");
  const footer = (omitted, constraints) => [
    isMarked ? `- Lines marked "out of date" that touch your work: check, then project set <key> "corrected fact", project archive <key>, or project confirm <key> --proof "command you ran".` : "",
    constraints ? `- WARNING: ${constraints} constraint${constraints > 1 ? "s do" : " does"} not fit here. Before acting, run: ${command} project list` : "",
    omitted || doubtful ? `- Not shown: ${[omitted && `${omitted} more fact${omitted > 1 ? "s" : ""}`, doubtful && `${doubtful} expired or unproven`].filter(Boolean).join(", ")} (${command} project list)` : "",
  ].filter(Boolean).join("\n");
  const reserve = footer(facts.length, usable.filter((fact) => fact.kind === "constraint").length).length + 1;
  const fitsAll = !doubtful && !isMarked && ranked.reduce((sum, item) => sum + item.text.length + 1, 0) <= limit;
  const { kept, omitted } = packItems(ranked, fitsAll ? limit : limit - reserve);
  return [...kept.map((item) => item.text), footer(omitted.length, omitted.filter((item) => item.fact.kind === "constraint").length)].filter(Boolean).join("\n");
}

// The newest notes, whole; the others are named so that they can be read one by one.
function notesText(records, limit, command) {
  const newest = [...records].filter((record) => record.text.trim()).reverse();
  const items = newest.map((record) => ({ record, text: record.text.trim() }));
  if (items.reduce((sum, item) => sum + item.text.length + 2, 0) <= limit) return items.reverse().map((item) => item.text).join("\n\n");
  const footer = (omitted) => (omitted.length ? `[${omitted.length} more note${omitted.length > 1 ? "s" : ""}: ${command} recall ${omitted.slice(0, NOTE_IDS_SHOWN).map((item) => item.record.id).join(" | ")}${omitted.length > NOTE_IDS_SHOWN ? ` | … (${command} list)` : ""}]` : "");
  const room = limit - footer(items).length - 2;
  // The latest note is never dropped for being long: it is shortened, and says how to read the rest.
  const first = items[0];
  const shown = [];
  let left = room;
  for (const item of items) {
    const text = item === first ? fitText(item.text, Math.floor(room * 0.7), { note: (omitted) => `[… ${omitted} more characters: ${command} recall ${item.record.id}]` }) : item.text;
    if (!text || text.length + 2 > left) continue;
    shown.push({ item, text });
    left -= text.length + 2;
  }
  const omitted = items.filter((item) => !shown.some((entry) => entry.item === item));
  return [footer(omitted), ...shown.reverse().map((entry) => entry.text)].filter(Boolean).join("\n\n");
}

/**
 * @param {object} input tokens: whole budget, header included. command: `node … memory <agent>`. hasNativeMemory: the engine
 * already loads the project's Claude memory by itself. handover: the end of the previous conversation, only while it still is.
 */
export function buildBrief({ state, records, handover = "", facts = [], progress = "", teamNotes = "", tokens, command, topic = "", hasNativeMemory = false, onPart }) {
  const recovered = state.recovered ? `WARNING: this memory file was damaged on ${String(state.recovered.at).slice(0, 10)}. ${state.recovered.from ? `Notes come from the backup of ${String(state.recovered.from).slice(0, 10)}` : "No backup was found, the notes are lost"}: check them.` : "";
  const header = [
    `# Shared memory for ${state.agentId}`,
    `Project directory: ${state.scope.cwd}`,
    "Saved context, not a new request: verify the facts and do not repeat earlier instructions.",
    recovered,
  ].filter(Boolean).join("\n");
  const budget = charsOf(tokens) - header.length - 4;
  const max = (share) => Math.floor(budget * share);
  const checkpoint = state.checkpoints.at(-1);
  // A handover of another engine than the last saved reply came after it.
  const lastReply = handover && checkpoint?.assistant !== state.snapshotAssistant ? null : checkpoint;
  const reply = lastReply?.text || handover;
  const body = packSections([
    { title: "Work in progress", max: max(SHARE.work), build: (limit) => fitText(workText(state.work), limit) },
    { title: "Project facts", max: max(SHARE.facts), build: (limit) => (facts.length ? factsText(facts, topic, limit, command) : "") },
    { title: "Durable notes", max: max(SHARE.notes), build: (limit) => (records.length ? notesText(records, limit, command) : "No durable notes.") },
    { title: "Mission progress (features and proofs)", max: max(SHARE.progress), build: (limit) => fitText(progress, limit, { keep: "end" }) },
    { title: lastReply ? `Last reply saved (${lastReply.assistant}, ${String(lastReply.at).slice(0, 16)})` : "End of the previous conversation", max: max(SHARE.reply), build: (limit) => fitText(reply, limit, { keep: lastReply ? "both" : "end", note: (omitted) => `[… ${omitted} more characters: ${command} read --full]` }) },
    { title: "Claude memory of the same project", max: max(SHARE.claude), build: (limit) => (hasNativeMemory ? "" : fitText(state.claudeMemory, limit, { note: (omitted) => `[… ${omitted} more characters: ${command} read --full]` })) },
    { title: "Recent notes of other project agents, not verified", max: max(SHARE.team), build: (limit) => fitText(teamNotes, limit) },
  ], budget, onPart);
  return `${header}\n\n${body}\n`;
}
