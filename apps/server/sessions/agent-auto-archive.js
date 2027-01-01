// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Agents that have finished leave the list by themselves: archived with their conversation after some days without
// activity, one at a time, and never while there is a doubt (agent-keep-reasons.js).
import { HOURLY, logEvent, swallow } from "../observability.js";

const DAY_MS = 24 * 60 * 60_000;
const SWEEP_MS = 30 * 60_000;
// After a start: agents come back first, and open devices say which agents hold an unsent text.
const FIRST_SWEEP_MS = 10 * 60_000;
export const AUTO_ARCHIVE_CHOICES = ["auto", "off", "1", "3", "7"];
const AUTO_DAYS_CREATED_BY_AGENT = 1;
const AUTO_DAYS_CREATED_BY_PERSON = 7;
/** Reason of the archives made here: a message brings those agents back (agent-revival.js). */
export const INACTIVE_REASON = "inactive";

/** @param {unknown} value */
export const cleanAutoArchive = (value) => (AUTO_ARCHIVE_CHOICES.includes(String(value)) ? String(value) : "auto");

/** Days without activity before this agent is archived, 0 for never. @param {any} entry @param {unknown} choice */
export function autoArchiveDays(entry, choice) {
  const setting = cleanAutoArchive(choice);
  if (setting === "off") return 0;
  if (setting === "auto") return entry?.creatorId ? AUTO_DAYS_CREATED_BY_AGENT : AUTO_DAYS_CREATED_BY_PERSON;
  return Number(setting);
}

/** Null when a date is missing or cannot be read: unknown is not "inactive". @param {any} entry @param {{ activityAt?: string }} [session] @param {number} [outputAtSeconds] */
export function lastActivityMs(entry, session = {}, outputAtSeconds = 0) {
  const stamps = ["workedAt", "agentStateUpdatedAt", "lastClaudeTurnCompletedAt", "switchedAt", "createdAt"].map((key) => entry?.[key]).filter(Boolean).map((value) => Date.parse(value));
  // Asleep, only its screen lives in tmux: recreated after a restart, it says nothing about the agent.
  if (!entry?.hibernatedAt) {
    if (session.activityAt) stamps.push(Date.parse(session.activityAt));
    if (outputAtSeconds) stamps.push(outputAtSeconds * 1000);
  }
  return stamps.length && stamps.every(Number.isFinite) ? Math.max(...stamps) : null;
}

export class AgentAutoArchive {
  /**
   * close(id, options): the shared archive-then-stop (SessionReset.archive). keepReason: agent-keep-reasons.js.
   * settingOf(profileId): the account's choice. isHeld(): another machine is in charge, nothing is closed here.
   * @param {{ store: any, tmux: any, archives: any, close: (id: string, options: any) => Promise<any>, keepReason: (session: any, entry: any, options?: any) => Promise<string | null>, settingOf: (profileId: string | null) => unknown, isHeld?: () => boolean, now?: () => number }} deps
   */
  constructor({ store, tmux, archives, close, keepReason, settingOf, isHeld = () => false, now = () => Date.now() }) {
    this.store = store;
    this.tmux = tmux;
    this.archives = archives;
    this.close = close;
    this.keepReason = keepReason;
    this.settingOf = settingOf;
    this.isHeld = isHeld;
    this.now = now;
    this.startedAtMs = now();
    /** @type {Promise<string[]> | null} */ this.running = null;
    /** @type {NodeJS.Timeout[]} */ this.timers = [];
  }

  /** @returns {Promise<string[]>} the agents archived by this pass */
  sweep() {
    this.running ||= this.#sweep().finally(() => { this.running = null; });
    return this.running;
  }

  async #sweep() {
    if (this.isHeld()) return [];
    await this.settleInterrupted();
    const archived = [];
    for (const session of await this.tmux.list()) {
      if (!session.managed || this.isHeld()) continue;
      // One that fails stays in the list and is tried again at the next pass.
      const isArchived = await this.#archiveIfFinished(session).catch((error) => {
        swallow("auto-archive.agent", { repeatMs: HOURLY })(error);
        return false;
      });
      if (isArchived) archived.push(session.id);
    }
    return archived;
  }

  #idleDays(session) {
    const entry = this.store.get(session.id);
    const days = entry ? autoArchiveDays(entry, this.settingOf(entry.profileId || null)) : 0;
    const activeAtMs = days ? lastActivityMs(entry, session, this.tmux.outputAt?.get(session.id)) : null;
    return activeAtMs !== null && this.now() - activeAtMs >= days * DAY_MS ? days : 0;
  }

  async #archiveIfFinished(session) {
    const { id } = session;
    if (!this.#idleDays(session) || await this.keepReason(session, this.store.get(id))) return false;
    // Under the lock that every message takes: one that arrives now is delivered first, or brings the agent back.
    return this.tmux.withSubmitLock(id, async () => {
      const live = (await this.tmux.list()).find((item) => item.id === id);
      const days = live && this.#idleDays(live);
      if (!days || await this.keepReason(live, this.store.get(id), { isLocked: true })) return false;
      const item = await this.close(id, { reason: INACTIVE_REASON, inactiveDays: days, needsConversation: true });
      if (item) logEvent("info", "agent_auto_archived", { sessionId: id, days });
      return Boolean(item);
    });
  }

  // A stop of the server between "archived" and "closed" left the agent on both sides. Alive, it is kept and its copy
  // goes; closed, only its record is left to remove. An older archive that holds something else is never the one to go.
  // Archives of this run belong to a closing that may still be going on.
  async settleInterrupted() {
    const doubles = (await this.archives.list()).filter((item) => this.store.get(item.id) && Date.parse(item.archivedAt) < this.startedAtMs);
    // One that cannot be settled stays as it is and must not hold back the others.
    for (const { id } of doubles) await this.#settle(id).catch(swallow("auto-archive.settle", { repeatMs: HOURLY }));
  }

  async #settle(id) {
    const entry = this.store.get(id);
    if (await this.tmux.exists(id)) {
      // Written first: without it the agent would not come back after a reboot, and its archive would be gone.
      if (entry.stopRequestedAt) await this.store.set(id, { ...entry, autoRestore: true, stopRequestedAt: null });
      await this.archives.clearDouble(id, entry);
    } else if (entry.stopRequestedAt && entry.autoRestore === false) {
      if (!await this.archives.holds(id, entry)) await this.archives.archive(id, entry);
      await this.store.remove(id);
    }
  }

  /** @param {{ firstMs?: number, everyMs?: number }} [times] */
  start({ firstMs = FIRST_SWEEP_MS, everyMs = SWEEP_MS } = {}) {
    this.stop();
    const run = () => { this.sweep().catch(swallow("auto-archive", { repeatMs: HOURLY })); };
    this.timers = [setTimeout(run, firstMs), setInterval(run, everyMs)];
    for (const timer of this.timers) timer.unref?.();
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }
}
