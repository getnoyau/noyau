// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Why an inactive agent is not archived by itself. A source that cannot be read keeps the agent: unknown is not "finished".
import { terminalDraft } from "../context-autocompact.js";
import { isSnoozedIndefinitely } from "../../../packages/shared/thread-lanes.js";
import { extractQuestions } from "../../../packages/shared/conversation-timeline.js";
import { lastFinalAnswer } from "../next-prompt.js";
import { HOURLY, swallow } from "../observability.js";

/** The agent's last reply ends by asking something. @param {any[]} messages @param {Set<string> | null} [ignored] */
export function asksQuestion(messages, ignored = null) {
  const paragraphs = String(lastFinalAnswer(messages)?.text || "").replace(/```[\s\S]*?(```|$)/g, " ").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  return paragraphs.length > 0 && extractQuestions(paragraphs.at(-1), { ignored }).length > 0;
}

/**
 * Each source answers for one agent, given (id, entry, session).
 * @param {{
 *   tmux: any,
 *   now?: () => number,
 *   isPinned: (id: string, entry: any) => boolean,
 *   isScheduled: (id: string, entry: any) => boolean,
 *   isBusy: (id: string, entry: any) => boolean | Promise<boolean>,
 *   statusOf: (session: any, entry: any) => Promise<{ state: string }>,
 *   isWaitedFor: (id: string, entry: any) => boolean | Promise<boolean>,
 *   messagesOf: (entry: any) => Promise<any[]>,
 *   ignoredQuestions?: (entry: any) => Set<string> | null,
 *   hasUnsent: (id: string, entry: any) => boolean,
 *   isOpen: (id: string) => boolean,
 *   hasBackgroundWork: (id: string, entry: any, session: any) => boolean | Promise<boolean>,
 *   hasUnpushedWork: (entry: any) => Promise<boolean>,
 * }} sources
 */
export function createKeepReason({ tmux, now = () => Date.now(), isPinned, isScheduled, isBusy, statusOf, isWaitedFor, messagesOf, ignoredQuestions = () => null, hasUnsent, isOpen, hasBackgroundWork, hasUnpushedWork }) {
  // Cheapest first: git and the process list are only read for an agent nothing else keeps.
  /** @type {[string, (id: string, entry: any, session: any, options: { isLocked?: boolean }) => boolean | Promise<boolean>][]} */
  const rules = [
    ["core", (_id, entry) => Boolean(entry.core)],
    ["pinned", (id, entry) => Boolean(entry.favorite) || entry.autoSettle === "never" || isPinned(id, entry)],
    ["snoozed", (_id, entry) => isSnoozedIndefinitely(entry.snoozedUntil) || Date.parse(entry.snoozedUntil || "") > now()],
    // A plain terminal has no conversation to keep.
    ["terminal", (_id, entry) => entry.assistant === "shell"],
    ["autonomous", (id, entry) => Boolean(entry.autonomy?.enabled) || isScheduled(id, entry)],
    ["working", (id, entry) => Boolean(entry.permissionRestartPending) || entry.migrationState === "summarizing" || Boolean(tmux.waking?.has(id)) || isBusy(id, entry)],
    // Our own lock is in submitQueues; a message waiting to be typed is in automaticQueues.
    ["unsent", (id, entry, _session, { isLocked }) => Boolean(tmux.automaticQueues?.has(id)) || (!isLocked && Boolean(tmux.submitQueues?.has(id))) || hasUnsent(id, entry)],
    ["open", (id) => isOpen(id)],
    ["waiting", (id, entry) => isWaitedFor(id, entry)],
    ["unsent", async (id, entry) => !entry.hibernatedAt && terminalDraft(await tmux.captureStyled(id))],
  ];

  /** @param {any} session @param {any} entry @param {{ isLocked?: boolean }} [options] @returns {Promise<string | null>} */
  return async function keepReason(session, entry, options = {}) {
    if (!entry) return "unknown";
    try {
      for (const [reason, applies] of rules) if (await applies(session.id, entry, session, options)) return reason;
      const { state } = await statusOf(session, entry);
      // "limited" and "error" also wait: for a quota, or for a person.
      if (state !== "available") return state === "working" ? "working" : "waiting";
      // Asleep, its screen no longer shows what it asked: the stored state and the conversation do.
      if (entry.hibernatedAt && ["working", "waiting"].includes(entry.agentState)) return entry.agentState;
      if (asksQuestion(await messagesOf(entry), ignoredQuestions(entry))) return "waiting";
      if (await hasBackgroundWork(session.id, entry, session)) return "background";
      if (await hasUnpushedWork(entry)) return "unpushed";
      return null;
    } catch (error) {
      swallow("auto-archive.keep-reason", { repeatMs: HOURLY })(error);
      return "unknown";
    }
  };
}
