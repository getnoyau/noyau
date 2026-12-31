// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Why an idle agent must not be put to sleep. A source that cannot be read keeps it awake: unknown is not "idle".
import { terminalDraft } from "../context-autocompact.js";
import { missionActive } from "../autonomy.js";
import { HOURLY, swallow } from "../observability.js";

/** Its engine finds the same conversation again when it wakes. @param {any} entry */
export function canSleep(entry) {
  return ["claude", "codex"].includes(entry?.assistant) || (entry?.assistant === "antigravity" && Boolean(entry.conversationId));
}

/** The person's default "Noyau" agent stays awake unless explicitly allowed to sleep. @param {any} metadata */
export function neverHibernate(metadata) {
  return metadata?.noHibernate === true || /^noyau$/i.test(String(metadata?.name || "").trim());
}

/**
 * Each source answers for one agent, given (id, entry, session).
 * @param {{
 *   tmux: any,
 *   statusOf: (session: any, entry: any) => Promise<{ state: string }>,
 *   isOpen: (id: string) => boolean,
 *   isMoving: (id: string) => boolean,
 *   hasUnsent: (id: string) => boolean,
 *   isWaitedFor: (id: string) => boolean,
 *   hasSubagents: (entry: any) => Promise<boolean>,
 *   hasCommands: (session: any) => Promise<boolean>,
 *   hasWakeup: (entry: any) => Promise<boolean>,
 * }} sources
 */
export function createAwakeReason({ tmux, statusOf, isOpen, isMoving, hasUnsent, isWaitedFor, hasSubagents, hasCommands, hasWakeup }) {
  // Cheapest first: files and the process list are only read for an agent nothing else keeps awake.
  /** @type {[string, (id: string, entry: any, session: any, options: { isLocked?: boolean, isUrgent?: boolean }) => boolean | Promise<boolean>][]} */
  const rules = [
    ["engine", (_id, entry) => !canSleep(entry)],
    ["core", (_id, entry) => neverHibernate(entry)],
    ["mission", (_id, entry) => Boolean(entry.autonomy?.enabled && missionActive(entry.autonomy) && !entry.autonomy.paused)],
    ["moving", (id, entry) => Boolean(entry.permissionRestartPending) || entry.migrationState === "summarizing" || Boolean(tmux.waking?.has(id)) || isMoving(id)],
    // Out of memory, an agent that is only being looked at sleeps too: its next message wakes it.
    ["open", (id, _entry, _session, { isUrgent }) => !isUrgent && isOpen(id)],
    // Our own lock is in submitQueues; a message waiting to be typed is in automaticQueues.
    ["unsent", (id, _entry, _session, { isLocked }) => Boolean(tmux.automaticQueues?.has(id)) || (!isLocked && Boolean(tmux.submitQueues?.has(id))) || hasUnsent(id)],
    ["waiting", (id) => isWaitedFor(id)],
    ["unsent", async (id) => terminalDraft(await tmux.captureStyled(id))],
    ["subagents", (_id, entry) => hasSubagents(entry)],
    ["commands", (_id, _entry, session) => hasCommands(session)],
    ["wakeup", (_id, entry) => hasWakeup(entry)],
  ];

  /** @param {any} session @param {any} entry @param {{ isLocked?: boolean, isUrgent?: boolean }} [options] @returns {Promise<string | null>} */
  return async function awakeReason(session, entry, options = {}) {
    if (!entry) return "unknown";
    try {
      for (const [reason, applies] of rules) if (await applies(session.id, entry, session, options)) return reason;
      // Last: the screen may have changed while the rest was read. "limited" waits for its quota, "error" for a person.
      const { state } = await statusOf(session, entry);
      return state === "available" ? null : state;
    } catch (error) {
      swallow("agents.awake-reason", { repeatMs: HOURLY })(error);
      return "unknown";
    }
  };
}
