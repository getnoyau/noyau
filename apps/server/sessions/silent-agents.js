// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// An agent that no longer takes its messages. On 2026-12-31 a coordinator stayed silent for 5 h 11 behind a text left in
// its input, and nobody knew. Noyau tries once more by itself, then tells the agent's owner, once until it answers again.
import fs from "node:fs/promises";
import { logEvent, swallow, HOURLY } from "../observability.js";

const TICK_MS = 15_000;
const RETRY_AFTER_MS = 3 * 60_000;
const ALERT_AFTER_MS = 5 * 60_000;
/** A turn that writes nothing for this long is stuck: a CLI's longest command in the foreground takes 10 minutes. */
const STALLED_MS = 11 * 60_000;
// One look may fall between two messages, or on a screen being redrawn.
const CALM_LOOKS = 2;
const TAIL_BYTES = 256 * 1024;

const CAUSES = {
  failed: "Its engine did not start.",
  asleep: "It did not wake up.",
  signIn: "It must be signed in again.",
  menu: "A menu or a question is open in its terminal.",
  input: "A text that was not sent is in its input. Send it or clear it.",
  stalled: "Its work has not moved for more than 10 minutes.",
  terminal: "Its terminal does not take the messages.",
};
/** @typedef {keyof typeof CAUSES} Cause */

export const silentAgentTag = (/** @type {string} */ agentId) => `silent-agent:${agentId}`;

/** What its owner reads. @param {{ name: string, cause: Cause, count: number, waitedMs: number }} silence */
export function silenceNotice({ name, cause, count, waitedMs }) {
  const minutes = Math.floor(waitedMs / 60_000);
  return { title: `${name} does not answer`, body: `${count === 1 ? "1 message has" : `${count} messages have`} been waiting for up to ${minutes} min. ${CAUSES[cause]}` };
}

/**
 * Why this agent takes no message, or null: it works, its person writes to it or stopped it, or it waits for its quota,
 * which has its own alert.
 * @param {{ isStopped?: boolean, isTyping?: boolean, hasFailed?: boolean, isAsleep?: boolean, state?: string, isBlocked?: boolean, hasMenu?: boolean, hasText?: boolean, hasSubagents?: boolean, quietMs?: number | null }} facts
 * quietMs: since the last line of its conversation, null when this engine keeps none @returns {Cause | null}
 */
export function silenceCause({ isStopped, isTyping, hasFailed, isAsleep, state, isBlocked, hasMenu, hasText, hasSubagents, quietMs = null }) {
  if (isStopped || isTyping || state === "limited") return null;
  if (hasFailed) return "failed";
  if (isAsleep) return "asleep";
  if (isBlocked) return "signIn";
  if (hasMenu) return "menu";
  if (state === "working") return !hasSubagents && quietMs !== null && quietMs >= STALLED_MS ? "stalled" : null;
  return hasText ? "input" : "terminal";
}

/**
 * When the agent last wrote in its conversation. Messages that only queue up behind its turn are not its work.
 * @param {string} file @returns {Promise<number | null>}
 */
export async function lastWorkAt(file) {
  const handle = await fs.open(file).catch(() => null);
  if (!handle) return null;
  try {
    const { size, mtimeMs } = await handle.stat();
    const length = Math.min(size, TAIL_BYTES);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    for (const line of buffer.toString("utf8").split("\n").reverse()) {
      if (!line.startsWith("{") || line.includes('"type":"queue-operation"')) continue;
      try { const at = Date.parse(JSON.parse(line).timestamp); if (at) return at; } catch { /* cut by the start of the tail */ }
    }
    return mtimeMs;
  } finally { await handle.close(); }
}

/** @typedef {{ sessionId: string, atMs: number, silentToldAtMs?: number }} Waiting */

export class SilentAgents {
  /**
   * waiting(): messages not delivered, oldest first, under the agent's present id. look(id): its cause, or null.
   * retry(id): types them again where that is safe. mark(id, at): kept with the messages, so that a restart tells nobody again.
   * tell(id, silence) and alerts() / clear(id): the owner's inbox, never the message queue that is stuck.
   * @param {{ waiting: () => Waiting[], look: (id: string) => Promise<Cause | null>, retry: (id: string) => unknown, mark: (id: string, atMs: number) => Promise<unknown>, tell: (id: string, silence: { cause: Cause, count: number, waitedMs: number }) => Promise<unknown>, alerts: () => string[], clear: (id: string) => Promise<unknown>, isPaused?: () => boolean, now?: () => number }} deps
   */
  constructor({ waiting, look, retry, mark, tell, alerts, clear, isPaused = () => false, now = () => Date.now() }) {
    this.deps = { waiting, look, retry, mark, tell, alerts, clear, isPaused };
    this.now = now;
    /** @type {Map<string, { sinceMs: number, oldestMs: number, calmLooks: number, isRetried: boolean }>} */ this.silent = new Map();
    /** @type {Promise<void> | null} */ this.running = null;
    /** @type {NodeJS.Timeout | null} */ this.timer = null;
  }

  tick() {
    this.running ||= this.#tick().finally(() => { this.running = null; });
    return this.running;
  }

  async #tick() {
    if (this.deps.isPaused()) return;
    /** @type {Map<string, Waiting[]>} */ const byAgent = new Map();
    for (const item of this.deps.waiting()) byAgent.set(item.sessionId, [...(byAgent.get(item.sessionId) || []), item]);
    for (const id of this.silent.keys()) if (!byAgent.has(id)) this.silent.delete(id);
    await Promise.all([...byAgent].map(([id, items]) => this.#check(id, items).catch(swallow("silent-agents.check", { repeatMs: HOURLY }))));
    for (const id of this.deps.alerts()) {
      if (this.silent.has(id)) continue;
      await this.deps.clear(id);
      logEvent("info", "agent_answers_again", { sessionId: id });
    }
  }

  /** @param {string} id @param {Waiting[]} items */
  async #check(id, items) {
    const now = this.now();
    const isTold = items.some((item) => item.silentToldAtMs);
    // A terminal that cannot even be read takes no message either.
    const cause = await this.deps.look(id).catch(() => /** @type {Cause} */ ("terminal"));
    const known = this.silent.get(id);
    if (!cause) {
      if (!known && !isTold) return;
      const calmLooks = (known?.calmLooks || 0) + 1;
      if (calmLooks < CALM_LOOKS) { this.silent.set(id, { sinceMs: now, oldestMs: items[0].atMs, isRetried: false, ...known, calmLooks }); return; }
      this.silent.delete(id);
      if (isTold) await this.deps.mark(id, 0);
      return;
    }
    // Its oldest message left: it takes them, the count starts again.
    const silence = known && (isTold || known.oldestMs === items[0].atMs) ? known : { sinceMs: now, oldestMs: items[0].atMs, calmLooks: 0, isRetried: false };
    silence.calmLooks = 0;
    this.silent.set(id, silence);
    if (isTold) { if (items.some((item) => !item.silentToldAtMs)) await this.deps.mark(id, now); return; }
    const silentMs = now - silence.sinceMs;
    if (!silence.isRetried && silentMs >= RETRY_AFTER_MS) {
      silence.isRetried = true;
      logEvent("warn", "agent_silent_retry", { sessionId: id, cause, waiting: items.length });
      // Not awaited: the queue that is stuck must not hold the alert.
      Promise.resolve(this.deps.retry(id)).catch(swallow("silent-agents.retry", { repeatMs: HOURLY }));
    }
    if (silentMs < ALERT_AFTER_MS) return;
    const told = { cause, count: items.length, waitedMs: now - items[0].atMs };
    await this.deps.tell(id, told);
    await this.deps.mark(id, now);
    logEvent("error", "agent_silent", { sessionId: id, ...told });
  }

  start() {
    this.stop();
    this.timer = setInterval(() => { this.tick().catch(swallow("silent-agents", { repeatMs: HOURLY })); }, TICK_MS);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
