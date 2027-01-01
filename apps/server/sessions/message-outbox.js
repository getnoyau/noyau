// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Messages on their way to an agent, kept on disk until its conversation holds them. Typing into a terminal proves
// nothing: a menu can swallow the text. While no input took it, it is typed again. Once Enter was pressed on it, it may
// have arrived without being found (another conversation file, a reset): one more try at most, then its author is told.
import crypto from "node:crypto";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { flushAtShutdown } from "../session-store.js";
import { stripInvisible } from "../submit-confirm.js";

const TICK_MS = 5_000;
const SETTLE_MS = 1_500;
const SETTLE_POLL_MS = 300;
// Longer than the 8 s after which an open app asks for its own retry: only one of the two types.
const RETRY_MS = [20_000, 30_000, 60_000, 5 * 60_000, 15 * 60_000];
// On screen but not in the conversation for this long: it may be there, or only be the trace of its typing. Not typed
// again, and not called delivered either.
const SHOWN_IS_DOUBT_MS = 60_000;
// A menu nobody closes: the author hears that the message waits.
const WARN_AFTER_MS = 2 * 60_000;
const KEEP_MS = 7 * 24 * 60 * 60_000;
const MAX_ENTERS = 2;
// An open app may still ask for a message given up: it is not typed for it either.
const REMEMBER_FAILED_MS = 60 * 60_000;
const HEAD_CHARS = 200;
const TAIL_CHARS = 60;

const HEADER = /^\s*\[Message inter-agent de «[^»\n]*»\]:/;
// "yes" is in many messages: a short one counts only when it is the whole message.
const SHORT_CHARS = 20;
const squash = (value) => stripInvisible(String(value ?? "").replace(/<\/?pasted_content[^>]*>/g, "")).replace(/\s+/g, "");

/** The conversation holds this message. The sender's header is the same on all its messages: it proves nothing. @param {string} held @param {string} text */
export function holdsMessage(held, text) {
  const body = squash(String(text).replace(HEADER, ""));
  const all = squash(held);
  if (body.length < SHORT_CHARS) return body.length > 0 && squash(String(held).replace(HEADER, "")) === body;
  return all.includes(body.slice(0, HEAD_CHARS)) && all.includes(body.slice(-TAIL_CHARS));
}

/** Commands ("/compact", "!ls") leave no message in the conversation: there is nothing to wait for. @param {string} text */
export const leavesTrace = (text) => /\S/.test(text) && !/^\s*[/!]/.test(text);

const digest = (text) => crypto.createHash("sha256").update(String(text ?? "").trim()).digest("hex");

/**
 * enters: how many times Enter was pressed on the text, seen in the input. attempts: tries where nothing was taken.
 * hasWorked: the agent worked since Enter. digest: all that is left of the text once its author knows it failed.
 * @typedef {{ id: string, sessionId: string, text: string, digest?: string, atMs: number, enteredAtMs: number, enters: number, triedAtMs: number, attempts: number, hasWorked?: boolean, reason?: string, from: { profileId: string | null, sessionId: string | null }, others?: string[], warnedAtMs?: number, failedAtMs?: number }} OutboxItem */

export class MessageOutbox {
  /**
   * incoming(id): messages the conversation received, [{ text, at }], or null when this engine keeps none that can be read.
   * stateOf(id, text): "free" | "typed" (still in the input) | "shown" (on screen) | "working" | "busy" (someone types) |
   * "menu" (only its person can go on) | "stopped".
   * hasWorkedSince(id, ms): its conversation or its state tells of work after that time.
   * send(id, text, isInInput, onEnter): types it again; onEnter just before Enter. currentId(id): the agent's id now, null when it is gone.
   * @param {{ file: string, incoming: (id: string) => Promise<{ text: string, at: number | null }[] | null>, stateOf: (id: string, text: string) => Promise<string>, send: (id: string, text: string, isInInput: boolean, onEnter: () => Promise<void>) => Promise<any>, hasWorkedSince?: (id: string, sinceMs: number) => Promise<boolean>, currentId?: (id: string) => string | null, ownerOf?: (id: string) => string | null, onBlocked?: (item: OutboxItem) => any, onFailed?: (item: OutboxItem, failure: { reason: string, isDoubtful: boolean }) => any, isPaused?: () => boolean, now?: () => number, wait?: (ms: number) => Promise<any> }} deps
   */
  constructor({ file, incoming, stateOf, send, hasWorkedSince = async () => false, currentId = (id) => id, ownerOf = () => null, onBlocked = () => {}, onFailed = () => {}, isPaused = () => false, now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
    this.file = file;
    this.incoming = incoming;
    this.stateOf = stateOf;
    this.send = send;
    this.hasWorkedSince = hasWorkedSince;
    this.currentId = currentId;
    this.onFailed = onFailed;
    this.ownerOf = ownerOf;
    this.onBlocked = onBlocked;
    this.isPaused = isPaused;
    this.now = now;
    this.wait = wait;
    /** @type {OutboxItem[]} */ this.items = [];
    /** Being typed right now. @type {Set<string>} */ this.active = new Set();
    /** @type {Promise<any>} */ this.written = Promise.resolve();
    /** The same, failures aside: what the server waits for before it stops. @type {Promise<any>} */ this.queue = Promise.resolve();
    flushAtShutdown(this);
    /** @type {NodeJS.Timeout | null} */ this.timer = null;
    /** @type {Promise<void> | null} */ this.running = null;
  }

  async load() {
    const value = await readJsonFile(this.file, []);
    this.items = [...(Array.isArray(value) ? value : []).filter((item) => item?.id && item.sessionId && (item.text || item.failedAtMs)), ...this.items];
    return this;
  }

  /** Resolves once what is waiting is on disk. */
  saved() { return this.written; }

  #save() {
    const write = this.written.catch(() => {}).then(() => writeJsonAtomic(this.file, this.items));
    this.written = write;
    this.queue = write.catch(swallow("message-outbox.save", { repeatMs: HOURLY }));
    return write;
  }

  /** Synchronous, so that two sends keep their order. @param {string} sessionId @param {string} text @param {{ profileId?: string | null, sessionId?: string | null } | null} [sender] who hears about it if it cannot go; the owner of the agent by default @returns {OutboxItem | null} */
  add(sessionId, text, sender = null) {
    if (!leavesTrace(text)) return null;
    const item = { id: crypto.randomUUID(), sessionId, text, atMs: this.now(), enteredAtMs: 0, enters: 0, triedAtMs: 0, attempts: 0, from: { profileId: sender?.profileId || this.ownerOf(sessionId), sessionId: sender?.sessionId || null } };
    this.items.push(item);
    this.active.add(item.id);
    void this.#save();
    return item;
  }

  /**
   * The input holds the text and Enter comes next. On disk first: after a crash, it must not look like never sent.
   * @param {OutboxItem | null} item @returns {Promise<void>}
   */
  async entered(item) {
    if (!item || !this.items.includes(item)) return;
    item.enteredAtMs = this.now();
    item.enters += 1;
    await this.#save().catch(() => {});
  }

  /** No longer being typed: the next pass looks after it. @param {OutboxItem | null} item */
  release(item) { if (item) this.active.delete(item.id); }

  /** @param {OutboxItem | null} item */
  remove(item) {
    if (!item) return;
    this.active.delete(item.id);
    const left = this.items.filter((other) => other !== item);
    if (left.length === this.items.length) return;
    this.items = left;
    void this.#save();
  }

  /** @param {string[]} names every id of the agent */
  has(names) { return this.items.some((item) => !item.failedAtMs && names.includes(item.sessionId)); }

  #find(sessionId, text) { return this.items.find((item) => !item.failedAtMs && item.sessionId === sessionId && item.text.trim() === String(text || "").trim()); }

  /** This server still answers for it. @param {string} sessionId @param {string} text */
  isKept(sessionId, text) { return Boolean(this.#find(sessionId, text)); }

  /** Typing it once more could double it. @param {string} sessionId @param {string} text */
  isSpent(sessionId, text) {
    const item = this.#find(sessionId, text);
    if (item) return item.enters >= MAX_ENTERS || Boolean(item.enters && item.hasWorked);
    return this.items.some((other) => other.failedAtMs && other.sessionId === sessionId && other.enters && other.digest === digest(text) && this.now() - other.failedAtMs < REMEMBER_FAILED_MS);
  }

  /** It is being typed by this server. @param {string} sessionId @param {string} text */
  isTyping(sessionId, text) { const item = this.#find(sessionId, text); return Boolean(item && this.active.has(item.id)); }

  /** An open app has it typed again: this counts as one of its tries. @param {string} sessionId @param {string} text */
  touch(sessionId, text) { const item = this.#find(sessionId, text); if (item) void this.entered(item); }

  /** @param {OutboxItem} item @param {string} id @returns {Promise<boolean | null>} null: this engine keeps nothing to look into */
  async #arrived(item, id) {
    const messages = await this.incoming(id);
    if (!messages) return null;
    const key = (message) => `${id}|${message.at}|${squash(message.text).slice(0, HEAD_CHARS)}`;
    // Never an earlier identical message: only a date rounded to the second may seem to come before.
    const isLater = (at) => !at || (at % 1_000 ? at > item.atMs : at >= item.atMs - (item.atMs % 1_000));
    const found = messages.find((message) => isLater(message.at) && !item.others?.includes(key(message)) && holdsMessage(message.text, item.text));
    if (!found) return false;
    // Sent twice on purpose: this arrival is not the other one's. Written with it, so that a restart does not forget.
    for (const other of this.items) if (other !== item && other.sessionId === item.sessionId && other.text === item.text && !other.failedAtMs) other.others = [...(other.others || []), key(found)];
    this.remove(item);
    return true;
  }

  /**
   * Waits a moment for the message to show in the conversation. False: it is kept here and will be typed again.
   * @param {OutboxItem | null} item
   */
  async settle(item, { timeoutMs = SETTLE_MS, isConfirmed = true } = {}) {
    if (!item) return true;
    const deadline = this.now() + timeoutMs;
    for (;;) {
      if (!this.items.includes(item)) return true;
      const id = this.currentId(item.sessionId);
      const arrived = id ? await this.#arrived(item, id).catch(() => false) : false;
      if (arrived) return true;
      // No conversation to look into: the screen, checked while typing, is the only witness.
      if (arrived === null && isConfirmed) { this.remove(item); return true; }
      if (this.now() >= deadline) break;
      await this.wait(SETTLE_POLL_MS);
    }
    await this.saved();
    return false;
  }

  tick() {
    this.running ||= this.#tick().finally(() => { this.running = null; });
    return this.running;
  }

  async #tick() {
    if (this.isPaused()) return;
    const seen = new Set();
    for (const item of [...this.items]) {
      if (item.failedAtMs) { if (item.text) await this.#tell(item); continue; }
      // One message at a time per agent, oldest first: they keep their order.
      if (seen.has(item.sessionId) || !this.items.includes(item)) continue;
      seen.add(item.sessionId);
      const pass = this.active.has(item.id) ? this.#warn(item) : this.#follow(item);
      await pass.catch(swallow("message-outbox.item", { repeatMs: HOURLY }));
    }
    const kept = this.items.filter((item) => (item.failedAtMs ? this.now() - item.failedAtMs < (item.text ? KEEP_MS : REMEMBER_FAILED_MS) : true));
    if (kept.length < this.items.length) { this.items = kept; void this.#save(); }
  }

  /** @param {OutboxItem} item */
  async #warn(item) {
    const id = this.currentId(item.sessionId);
    if (item.warnedAtMs || !id || this.now() - item.atMs < WARN_AFTER_MS || await this.stateOf(id, item.text) !== "menu") return;
    item.warnedAtMs = this.now();
    void this.#save();
    await this.onBlocked(item);
  }

  /** @param {OutboxItem} item */
  async #follow(item) {
    if (this.now() - item.atMs > KEEP_MS) return this.#fail(item, "it waited for too long");
    const id = this.currentId(item.sessionId);
    if (!id) return this.#fail(item, "the agent is gone");
    if (item.enters) {
      const arrived = await this.#arrived(item, id);
      if (arrived) return undefined;
      if (arrived === null) return this.remove(item);
    }
    const tries = item.enters || item.attempts;
    const triedAtMs = Math.max(item.enteredAtMs, item.triedAtMs);
    if (tries && this.now() - triedAtMs < RETRY_MS[Math.min(tries, RETRY_MS.length) - 1]) return undefined;
    const state = await this.stateOf(id, item.text);
    // The person stopped the agent: what goes back to work is theirs to decide.
    if (state === "stopped") return item.enters ? this.#fail(item, "the agent was stopped") : undefined;
    if (state === "working" && item.enters && !item.hasWorked) { item.hasWorked = true; void this.#save(); }
    if (state === "working" || state === "busy") return undefined;
    if (state === "shown" && item.enters && this.now() - item.enteredAtMs <= SHOWN_IS_DOUBT_MS) return undefined;
    // It may be there without being found. Doing the work twice is worse than asking its author to look.
    if (item.enters && (state === "shown" || item.enters >= MAX_ENTERS || item.hasWorked || await this.hasWorkedSince(id, item.enteredAtMs))) return this.#fail(item, "it was sent, but cannot be found in the conversation");
    if (state === "menu") return this.#warn(item);
    if (item.attempts >= RETRY_MS.length) return this.#fail(item, "the agent never took it");
    return this.#sendAgain(item, id, state === "typed");
  }

  /** @param {OutboxItem} item @param {string} id @param {boolean} isInInput */
  async #sendAgain(item, id, isInInput) {
    const { enters } = item;
    this.active.add(item.id);
    try {
      await this.send(id, item.text, isInInput, () => this.entered(item));
      logEvent("warn", "message_sent_again", { sessionId: id, enters: item.enters, attempts: item.attempts });
    } finally {
      this.active.delete(item.id);
      if (item.enters === enters) {
        item.attempts += 1;
        item.triedAtMs = this.now();
        void this.#save();
      }
    }
    await this.settle(item);
  }

  /** @param {OutboxItem} item @param {string} reason */
  async #fail(item, reason) {
    item.failedAtMs = this.now();
    item.reason = reason;
    void this.#save();
    logEvent("error", "message_undelivered", { sessionId: item.sessionId, reason });
    await this.#tell(item);
  }

  // The text goes as soon as its author knows; until then a later pass tells them.
  /** @param {OutboxItem} item */
  async #tell(item) {
    try { await this.onFailed(item, { reason: item.reason || "", isDoubtful: item.enters > 0 }); }
    catch (error) { swallow("message-outbox.tell", { repeatMs: HOURLY })(error); return; }
    item.digest = digest(item.text);
    item.text = "";
    delete item.others;
    void this.#save();
  }

  /** The sender has already been answered, and the message can no longer go. @param {OutboxItem | null} item @param {string} reason */
  async giveUp(item, reason) {
    if (!item) return;
    this.active.delete(item.id);
    if (!this.items.includes(item)) this.items.push(item);
    await this.#fail(item, reason);
  }

  start() {
    this.stop();
    this.timer = setInterval(() => { if (this.items.length) this.tick().catch(swallow("message-outbox", { repeatMs: HOURLY })); }, TICK_MS);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}
