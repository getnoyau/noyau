// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// When an agent last worked or received a message: the age a person reads. tmux's own dates do not say it: one moves only
// when somebody opens or types in the terminal, the other also when the screen is merely drawn again.
import { HOURLY, swallow } from "../observability.js";

const MINUTE_MS = 60_000;
// While it works, the kept date is written again only this often: a restart of Noyau loses a few minutes at most.
const SAVE_MS = 5 * MINUTE_MS;

const dateOf = (/** @type {unknown} */ value) => Date.parse(String(value || "")) || 0;

export class AgentWorkClock {
  /** @param {{ store: any, now?: () => number }} deps */
  constructor({ store, now = Date.now }) {
    this.store = store;
    this.now = now;
    /** @type {Map<string, number>} last time each agent was seen at work */
    this.seen = new Map();
  }

  /** A message arrived, or a turn ended. @param {string} id */
  worked(id) { this.save(id, this.now()); }

  /** @param {string} id @param {number} at */
  save(id, at) {
    const entry = this.store.get(id);
    if (!entry) return;
    void this.store.set(id, { ...entry, workedAt: new Date(at).toISOString() }).catch(swallow("agent-work-clock.save", { repeatMs: HOURLY }));
  }

  /**
   * The date to show, or null when nothing says it. status: what the agent does now. An empty screen proves nothing:
   * its state is then guessed from the terminal's last visit.
   * @param {string} id @param {{ state?: string, subagents?: unknown } | null} [status] @param {string} [pane] @returns {string | null}
   */
  read(id, status = null, pane = "") {
    const entry = this.store.get(id) || {};
    const kept = dateOf(entry.workedAt);
    if (status?.subagents || (status?.state === "working" && String(pane || "").trim())) {
      const now = this.now();
      this.seen.set(id, now);
      if (now - kept >= SAVE_MS) this.save(id, now);
      // By the minute, so that agents at work keep their order from one reading to the next.
      return new Date(Math.max(kept, now - (now % MINUTE_MS))).toISOString();
    }
    const seen = this.seen.get(id) || 0;
    this.seen.delete(id);
    // An agent from before this date existed: what was known is kept once, since a relaunch moves the date of its state.
    const at = Math.max(kept || Math.max(dateOf(entry.lastClaudeTurnCompletedAt), dateOf(entry.agentStateUpdatedAt)), seen);
    if (!at) return null;
    if (at > kept) this.save(id, at);
    return new Date(at).toISOString();
  }
}
