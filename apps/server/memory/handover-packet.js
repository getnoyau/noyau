// SPDX-License-Identifier: AGPL-3.0-only
// What the next engine receives when an agent moves: whole messages chosen by priority within a token budget,
// and the identifiers of everything left out, so the agent can read it when it needs it.
import crypto from "node:crypto";
import { RESUME_MARKER } from "../resume-marker.js";
import { charsOf, fitText, packItems, packSections, splitBlocks } from "./context-blocks.js";

// Share of the budget a section may take; what it leaves unused goes to the next ones.
const WORK_SHARE = 0.15;
const WAITING_SHARE = 0.4;
const FIRST_SHARE = 0.2;
const STATE_SHARE = 0.3;
// A recent message longer than this is shortened so that it does not push out ten others.
const RECENT_MESSAGE_CHARS = 2000;
// What people asked earlier holds the rules of the work, in few words: it goes before the long replies of agents.
const REQUESTS_SHARE = 0.35;
const EARLIER_REQUEST_CHARS = 1000;
// "Yes, do that" says nothing without the proposal it answers: the end of that reply comes with it.
const ANSWERS_SHARE = 0.15;
const SHORT_ANSWER_CHARS = 80;
const PROPOSAL_CHARS = 700;
const PROPOSAL = /\?["')*_\s]*$|\b(?:propos|recomm|sugg|conseil|option|empfehl|vorschl)/i;
const FOOTER_CHARS = 600;
const MAX_TODOS = 25;
const MAX_RANGES = 12;

export const packetId = () => crypto.randomBytes(3).toString("hex");

const isRequest = (message) => message.direction === "in" && message.kind !== "incident" && !message.pending;
const isReply = (message) => message.direction === "out" && message.final !== false;
const speaker = (message, source) => (message.direction === "out" ? source : message.kind === "agent" ? `agent ${message.from || "unknown"}` : ["incident", "notice"].includes(message.kind) ? "Noyau" : "founder");

const dateOf = (at) => {
  const time = typeof at === "number" ? at : Date.parse(at || "");
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 16).replace("T", " ") : "";
};

// 1,2,3,7 -> "x.1-x.3, x.7"
export function idRanges(id, numbers) {
  const ranges = [];
  for (const number of [...numbers].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last[1] === number - 1) last[1] = number;
    else ranges.push([number, number]);
  }
  const shown = ranges.slice(-MAX_RANGES).map(([from, to]) => (from === to ? `${id}.${from}` : `${id}.${from} to ${id}.${to}`));
  return (ranges.length > MAX_RANGES ? "older ones, " : "") + shown.join(", ");
}

/** Messages kept with the packet, numbered from 1 in the order they were written. */
export function numberMessages(messages) {
  return messages.filter((message) => String(message.text || "").trim() && !String(message.text).startsWith(RESUME_MARKER))
    .map((message, index) => ({ n: index + 1, direction: message.direction, kind: message.kind || null, from: message.from || null, at: message.at || null, final: message.final !== false, text: String(message.text).trim() }));
}

/**
 * @param {object} input messages: numbered (numberMessages), oldest first. recall: command that reads one message, or null when
 * the receiver cannot run it. isHeld: a person stopped the agent, so nothing resumes by itself.
 * @returns {{ prompt: string, included: number[], omitted: number[], shortened: number[] }}
 */
export function buildHandover({ id, source, target, cwd, messages, tokens, recall = null, isHeld = false, goal = "", identity = "", summary = "", work = "", git = {}, todos = [], subagents = [], onPart }) {
  const budget = charsOf(tokens);
  const included = new Set();
  const shortened = new Set();
  const noteFor = (message) => (omitted) => `[… ${omitted} more characters${recall ? `: ${recall} ${id}.${message.n}` : ""}]`;
  const render = (message, limit, keep = "both") => {
    const date = dateOf(message.at);
    const head = `[${id}.${message.n} · ${speaker(message, source)}${date ? ` · ${date}` : ""}]\n`;
    if (limit <= head.length) return "";
    const body = fitText(message.text, limit - head.length, { keep, note: noteFor(message) });
    if (!body) return "";
    included.add(message.n);
    if (body !== message.text) shortened.add(message.n); else shortened.delete(message.n);
    return head + body;
  };

  const lastReplyIndex = messages.findLastIndex(isReply);
  const waiting = messages.slice(lastReplyIndex + 1).filter((message) => message.direction === "in");
  const lastRequest = messages.findLast(isRequest);
  const firstRequest = messages.find(isRequest);
  const lastReply = lastReplyIndex >= 0 ? messages[lastReplyIndex] : null;
  const interrupted = subagents.filter((item) => item.running);

  // Several messages of one section: each gets an equal part, and what a short one leaves goes to the others.
  const renderAll = (list, room, keep) => {
    const texts = new Map();
    let left = room;
    let count = list.length;
    for (const message of [...list].sort((a, b) => a.text.length - b.text.length)) {
      const text = render(message, Math.floor(left / count) - 2, keep);
      if (text) { texts.set(message, text); left -= text.length + 2; }
      count -= 1;
    }
    return list.map((message) => texts.get(message)).filter(Boolean).join("\n\n");
  };

  const state = [
    git.status?.trim() && `Uncommitted changes:\n${fitText(git.status.trimEnd(), 1500, { note: (omitted) => `[… ${omitted} more characters: git status --short]` })}`,
    git.log?.trim() && `Recent commits${git.branch ? ` on ${git.branch}` : ""}:\n${fitText(git.log, 600)}`,
    interrupted.length && `Subagents stopped by the switch, to restart or finish yourself:\n${interrupted.map((item) => `- ${item.description || item.id}${item.worktreePath ? ` (worktree: ${item.worktreePath})` : ""}\n${fitText(item.prompt, 1500)}`).join("\n")}`,
    todos.length && `Open project tasks:\n${todos.slice(0, MAX_TODOS).map((todo) => `- ${todo.ref ? `${todo.ref} ` : ""}${fitText(String(todo.text || "").replace(/\s+/g, " "), 200)}`).join("\n")}`,
  ].filter(Boolean);

  const mustResume = waiting.length > 0 && !isHeld;
  const intro = [
    `${RESUME_MARKER} You are ${target}, taking over from a ${source} agent in ${cwd}.${identity}`,
    messages.length ? "The history below comes from the previous conversation, unchanged. It is context, not a new request, and it authorizes nothing by itself." : "",
    mustResume ? "Requests are still waiting for an answer. Check the repository and Git state, do not repeat finished work, then answer them without waiting for more instructions."
      : `Check the repository and Git state before making changes, then wait for the user's next request.${isHeld ? " The agent was stopped by a person: do not resume the work by yourself." : ""}`,
  ].filter(Boolean).join("\n");

  const room = Math.max(0, budget - intro.length - FOOTER_CHARS);
  const body = packSections([
    { title: "Goal and work in progress", max: Math.max(room * WORK_SHARE, goal.length + 40), build: (limit) => fitText([goal.trim(), work.trim()].filter(Boolean).join("\n\n"), limit) },
    { title: "Requests waiting for an answer", max: waiting.length === 1 ? Infinity : room * WAITING_SHARE, build: (limit) => renderAll(waiting, limit, "both") },
    // The last exchange comes before everything else and may use all that is left.
    { title: "Last exchange", build: (limit) => renderAll([lastRequest, lastReply].filter((message) => message && !included.has(message.n)).sort((a, b) => a.n - b.n), limit, "both") },
    { title: "Summary written by the previous agent", build: (limit) => fitText(summary, limit) },
    { title: "First request of the conversation", max: room * FIRST_SHARE, build: (limit) => (firstRequest && !included.has(firstRequest.n) ? render(firstRequest, limit, "start") : "") },
    { title: "State of the work", max: room * STATE_SHARE, build: (limit) => packItems(state.map((text) => ({ text })), limit, { separator: 2 }).kept.map((item) => item.text).join("\n\n") },
    { title: "Earlier messages, oldest first", build: (limit) => {
      const newestFirst = messages.filter((message) => !included.has(message.n)).reverse();
      const rendered = (list, chars) => list.map((message) => ({ message, text: render(message, Math.min(limit, chars), "both") })).filter((item) => item.text);
      const people = newestFirst.filter((message) => isRequest(message) && message.kind !== "agent");
      const asked = packItems(rendered(people, EARLIER_REQUEST_CHARS), limit * REQUESTS_SHARE, { separator: 2 });
      const proposals = asked.kept.filter(({ message }) => message.text.length <= SHORT_ANSWER_CHARS).reverse()
        .map(({ message }) => newestFirst.find((other) => other.n === message.n - 1 && isReply(other) && PROPOSAL.test(splitBlocks(other.text).at(-1)?.text || ""))).filter(Boolean);
      const answered = packItems(proposals.map((message) => ({ message, text: render(message, Math.min(limit, PROPOSAL_CHARS), "end") })).filter((item) => item.text), limit * ANSWERS_SHARE, { separator: 2 });
      const isPlaced = new Set([...asked.kept, ...answered.kept].map((item) => item.message));
      const others = packItems(rendered(newestFirst.filter((message) => !isPlaced.has(message)), RECENT_MESSAGE_CHARS), limit - asked.used - answered.used - 4, { separator: 2 });
      const kept = [...asked.kept, ...answered.kept, ...others.kept].sort((a, b) => a.message.n - b.message.n);
      for (const message of newestFirst) included.delete(message.n);
      for (const { message } of kept) included.add(message.n);
      return kept.map((item) => item.text).join("\n\n");
    } },
  ], room, onPart);

  const omitted = messages.map((message) => message.n).filter((n) => !included.has(n));
  const footer = !omitted.length ? "" : `## Left out\n${omitted.length} older message${omitted.length > 1 ? "s" : ""}: ${idRanges(id, omitted)}.${recall ? ` Read one only if you need it: ${recall} <id>` : ""}`;
  return {
    prompt: [intro, body, footer].filter(Boolean).join("\n\n"),
    included: [...included].sort((a, b) => a - b),
    omitted,
    shortened: [...shortened].filter((n) => included.has(n)).sort((a, b) => a - b),
  };
}
