// SPDX-License-Identifier: AGPL-3.0-only
// Automatic restart of a saturated agent: deterministic loop, no LLM. Same effects as the /fresh button.
// Only an already saturated agent pays for the costly checks (terminal capture, sub-agents).
import { contextAdvice } from "./context-advice.js";
import { missionActive } from "./autonomy.js";

const HOUR_MS = 3_600_000;
// activeWithinMs: a dormant agent has nothing to resume, and restarting it would cost a turn for nothing.
// spacingMs: several saturated agents restart one after another, never all together.
const AUTO_FRESH_POLICY = { tickMs: 60_000, minIntervalMs: HOUR_MS, startupMs: 60_000, activeWithinMs: 2 * HOUR_MS, spacingMs: 5 * 60_000 };
const ENGINES = new Set(["claude", "codex", "antigravity"]);

// Measured only on the transcript linked to this agent: never inferred from the folder or the screen.
export function boundSource(entry) {
  if (entry.assistant === "claude") return entry.agentSessionId && entry.transcriptPath && String(entry.transcriptPath).endsWith(`${entry.agentSessionId}.jsonl`) ? entry.transcriptPath : null;
  if (entry.assistant === "codex") return entry.threadId || null;
  if (entry.assistant === "antigravity") return entry.conversationId || null;
  return null;
}

export class ContextAutoFresh {
  constructor({ store, list, measure, blocker, fresh, notify = async () => {}, now = () => Date.now(), policy = AUTO_FRESH_POLICY, log = console }) {
    Object.assign(this, { store, list, measure, blocker, fresh, notify, now, policy, log });
    this.timer = null;
    this.running = null;
    this.inFlight = new Set();
    this.lastLaunchAt = 0;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick().catch((error) => this.log.warn?.(`[relance auto] ${error.message}`)); }, this.policy.tickMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    if (this.running) return this.running;
    this.running = this.runTick().finally(() => { this.running = null; });
    return this.running;
  }

  async runTick() {
    const sessions = await this.list();
    // One agent at a time: the loop saturates neither the disk nor the event loop, even with 40 agents.
    for (const session of sessions) {
      await this.check(session).catch((error) => this.log.warn?.(`[relance auto] ${session.id}: ${error.message}`));
    }
  }

  async check(session) {
    const { id } = session;
    const entry = this.store.get(id);
    if (!entry || !ENGINES.has(entry.assistant) || entry.autoFresh === false || !boundSource(entry)) return false;
    // A mission agent already restarts fresh every cycle; restarting it here would spend outside its cap.
    if (entry.autonomy?.enabled && missionActive(entry.autonomy)) return false;
    if (this.inFlight.has(id)) return false;
    const usage = await this.measure(session, entry);
    if (contextAdvice({ assistant: entry.assistant, usage })?.level !== "saturated") return false;
    const now = this.now();
    if (Number.isFinite(usage?.lastActivityMs) && now - usage.lastActivityMs > this.policy.activeWithinMs) return false;
    const latest = this.store.get(id);
    if (!latest || latest.autoFresh === false) return false;
    const last = Date.parse(latest.autoFreshState?.lastAt || "") || 0;
    if (now - last < this.policy.minIntervalMs) return this.notifyLoop(id, latest);
    if (now - this.lastLaunchAt < this.policy.spacingMs) return false;
    if (now - (Date.parse(latest.restoredAt || "") || 0) < this.policy.startupMs) return false;
    if (latest.contextTransition || latest.migrationState === "summarizing") return false;
    if (await this.blocker(id, latest)) return false;
    return this.launch(id, now);
  }

  // Still saturated less than an hour after a restart: restarting would fix nothing. The founder is notified once.
  async notifyLoop(id, entry) {
    const state = entry.autoFreshState;
    if (state.notifiedFor === state.lastAt) return false;
    await this.store.set(id, { ...entry, autoFreshState: { ...state, notifiedFor: state.lastAt } });
    await this.notify(entry, `${entry.name || "Agent"} has a full context again`, "Context filled up again less than an hour after the automatic restart. It will not restart automatically again right away. You can still use the restart button.").catch(() => {});
    return false;
  }

  // The counter is written before restarting: a server restart during the restart cannot replay it.
  async launch(id, now) {
    const entry = this.store.get(id);
    await this.store.set(id, { ...entry, autoFreshState: { ...entry.autoFreshState, lastAt: new Date(now).toISOString() } });
    this.inFlight.add(id);
    this.lastLaunchAt = now;
    try {
      await this.fresh(id);
      return true;
    } catch (error) {
      this.log.warn?.(`[relance auto] ${id}: ${error.message}`);
      return false;
    } finally {
      this.inFlight.delete(id);
    }
  }
}
