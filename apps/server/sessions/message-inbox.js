// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Messages between agents that are read, not typed. They are kept in the message queue, marked isBoxed: a short fixed
// line wakes the agent, and they leave the queue once there is proof that it has them.
// Waiting -> given (deliveredAtMs) -> read (removed). Given and not proven for a while, it waits again.
import { HOURLY, swallow } from "../observability.js";
import { framedBytes, inboxMaxBytes, WAKE_LINE } from "./inbox-line.js";

/** An agent at rest that has not shown what it was given: it is given again. */
const PROOF_MS = 60_000;
const MAX_DELIVERIES = 3;
const REWAKE_MS = [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000];
/** Lines typed with nothing read in between, after which no more is typed. */
const MAX_LINES = 4;
const RESTING = ["free", "shown"];

/** @typedef {import("./message-outbox.js").OutboxItem} OutboxItem */

export class MessageInbox {
  /**
   * type(id, line): types the wake line. enter(id, line): presses Enter on a line left in the input.
   * hasProof(id, messageId, text): its transcript holds the whole message. maxBytes(id): what its engine prints whole. isInputClear(id): nothing is written in its input now.
   * @param {{ outbox: import("./message-outbox.js").MessageOutbox, type: (id: string, line: string) => Promise<any>, enter: (id: string, line: string) => Promise<any>, hasProof: (id: string, messageId: string, text: string) => Promise<boolean>, maxBytes?: (id: string) => number, isInputClear?: (id: string) => Promise<boolean>, isEnabled?: () => boolean, now?: () => number }} deps
   */
  constructor({ outbox, type, enter, hasProof, isInputClear = async () => true, maxBytes = () => inboxMaxBytes(), isEnabled = () => false, now = () => Date.now() }) {
    this.outbox = outbox;
    this.type = type;
    this.enter = enter;
    this.hasProof = hasProof;
    this.isInputClear = isInputClear;
    this.maxBytes = maxBytes;
    this.isEnabled = isEnabled;
    this.now = now;
    /** Per agent, the line still to be answered: when it was typed, how often, whether it is being typed. Answered: the agent
     * took messages but not all of them. @type {Map<string, { atMs: number, times: number, isTyping: boolean, isAnswered?: boolean }>} */
    this.lines = new Map();
    outbox.onTick = () => this.tick();
  }

  /** @param {string} sessionId @param {string} text @param {{ profileId?: string | null, sessionId?: string | null } | null} sender @param {{ isStop?: boolean }} [options] */
  async post(sessionId, text, sender, { isStop = false } = {}) {
    const item = this.outbox.add(sessionId, text, sender, { isBoxed: true, ...(isStop ? { isStop: true } : {}) });
    this.outbox.release(item);
    await this.outbox.saved();
    // Nothing else was waiting: an older line, whatever became of it, no longer counts.
    const id = this.outbox.currentId(sessionId);
    if (id && this.#held(id).length === 1 && !this.lines.get(id)?.isTyping) this.lines.delete(id);
    void this.tick().catch(swallow("message-inbox.post", { repeatMs: HOURLY }));
    return item;
  }

  /** What an agent has not read, a stop order first, then oldest first. @param {string} id @returns {OutboxItem[]} */
  #held(id) {
    const held = this.outbox.items.filter((item) => item.isBoxed && !item.failedAtMs && this.outbox.currentId(item.sessionId) === id);
    return held.sort((a, b) => Number(Boolean(b.isStop)) - Number(Boolean(a.isStop)) || a.atMs - b.atMs);
  }

  /**
   * Gives an agent its messages, whole ones only, in order, as many as fit.
   * @param {string} id @param {{ by: "hook" | "inbox", maxChars?: number }} options
   */
  async take(id, { by, maxChars = Number.POSITIVE_INFINITY }) {
    // The command also returns what was given and not proven: asking again means it was not seen.
    const held = this.#held(id).filter((item) => by === "inbox" || !item.deliveredAtMs);
    const given = [];
    // The hook has its own, smaller limit; the command never prints more than its engine keeps.
    const limit = by === "inbox" ? Math.min(maxChars, this.maxBytes(id)) : maxChars;
    let length = 0;
    for (const item of held) {
      length += framedBytes(item.text);
      if (length > limit) break;
      given.push(item);
    }
    for (const item of given) Object.assign(item, { deliveredAtMs: this.now(), deliveredBy: by, deliveries: (item.deliveries || 0) + 1 });
    if (given.length) {
      // Something was read: the count of unanswered lines starts over.
      for (const item of this.#held(id)) Object.assign(item, { lines: 0, isGivenUp: false });
      await this.outbox.persist();
      // The line is used up. The next message gets its own, mid-turn too; what did not fit waits for the agent to rest.
      const line = this.lines.get(id);
      if (given.length === held.length) this.lines.delete(id);
      else if (line) line.isAnswered = true;
    }
    return { messages: given.map(({ id: messageId, text }) => ({ id: messageId, text })), left: held.length - given.length };
  }

  /** The command printed them: read. @param {string} id @param {string[]} messageIds */
  read(id, messageIds) {
    for (const item of this.#held(id)) if (messageIds.includes(item.id)) this.outbox.remove(item);
  }

  async tick() {
    if (this.outbox.isPaused()) return;
    const agents = new Set(this.outbox.items.filter((item) => item.isBoxed && !item.failedAtMs).map((item) => this.outbox.currentId(item.sessionId)).filter(Boolean));
    for (const id of this.lines.keys()) if (!agents.has(id)) this.lines.delete(id);
    for (const id of agents) await this.#follow(/** @type {string} */ (id)).catch(swallow("message-inbox.follow", { repeatMs: HOURLY }));
  }

  /** @param {string} id */
  async #follow(id) {
    // Too long for this engine (the agent changed engine since): the queue types it, as it does the others.
    const tooLong = this.#held(id).filter((item) => !item.deliveredAtMs && framedBytes(item.text) > this.maxBytes(id));
    for (const item of tooLong) item.isBoxed = false;
    if (tooLong.length) await this.outbox.persist();
    let state = null;
    const stateOfLine = async () => (state ??= await this.outbox.stateOf(id, WAKE_LINE));
    for (const item of this.#held(id).filter((held) => held.deliveredAtMs)) {
      if (await this.hasProof(id, item.id, item.text)) { this.outbox.remove(item); continue; }
      if (this.now() - item.deliveredAtMs < PROOF_MS || !RESTING.includes(await stateOfLine())) continue;
      if ((item.deliveries || 0) >= MAX_DELIVERIES) { await this.outbox.fail(item, "it was given to the agent, but cannot be found in its conversation"); continue; }
      item.deliveredAtMs = 0;
      await this.outbox.persist();
    }
    if (!this.#held(id).some((item) => !item.deliveredAtMs)) return;
    // The person's own message goes first: no line is typed in front of it.
    if (this.outbox.items.some((item) => !item.isBoxed && !item.failedAtMs && !item.from.sessionId && this.outbox.currentId(item.sessionId) === id)) return;
    const line = this.lines.get(id);
    if (line?.isTyping) return;
    const now = await stateOfLine();
    if (now === "typed") { await this.enter(id, WAKE_LINE); return; }
    // One line at a time: a second one only once the agent rests, and has had the time to answer the first.
    const isEarly = () => Boolean(line && !line.isAnswered && this.now() - line.atMs < REWAKE_MS[Math.min(line.times, REWAKE_MS.length) - 1]);
    if (line ? !RESTING.includes(now) || isEarly() : !["free", "shown", "working"].includes(now)) return;
    const unread = this.#held(id).filter((item) => !item.deliveredAtMs);
    if (unread.some((item) => (item.lines || 0) >= MAX_LINES)) {
      // Each author hears once; the silent-agent alert takes over from here.
      if (!RESTING.includes(now)) return;
      for (const item of unread.filter((held) => !held.isGivenUp)) {
        item.isGivenUp = true;
        await this.outbox.persist();
        await this.outbox.onBlocked(item, "unread");
      }
      return;
    }
    // Read on the screen itself: a line typed after someone's words would send both.
    if (!await this.isInputClear(id)) return;
    const next = { atMs: this.now(), times: line && !line.isAnswered ? line.times + 1 : 1, isTyping: true };
    this.lines.set(id, next);
    for (const item of unread) item.lines = (item.lines || 0) + 1;
    // Not awaited: typing waits for a free composer, and the other agents must not wait for it.
    void this.type(id, WAKE_LINE).catch(swallow("message-inbox.type", { repeatMs: HOURLY })).finally(() => { next.isTyping = false; next.atMs = this.now(); });
    await this.outbox.persist();
  }
}
