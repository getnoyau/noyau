// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Messages on their way to an agent, kept on disk until its conversation holds them. Typing into a terminal proves
// nothing: a menu can swallow the text. One that did not arrive is typed again, and never while it could still arrive.
import crypto from "node:crypto";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { stripInvisible } from "../submit-confirm.js";

const TICK_MS = 5_000;
const SETTLE_MS = 1_500;
const SETTLE_POLL_MS = 300;
// Longer than the 8 s after which an open app asks for its own retry: only one of the two types.
const RETRY_MS = [20_000, 30_000, 60_000, 5 * 60_000, 15 * 60_000];
// On screen but not in the transcript for this long: the engine has it, typing it again would double it.
const SHOWN_IS_ENOUGH_MS = 60_000;
// A menu nobody closes: the author hears that the message waits.
const WARN_AFTER_MS = 2 * 60_000;
const KEEP_MS = 7 * 24 * 60 * 60_000;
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

/** @typedef {{ id: string, sessionId: string, text: string, atMs: number, typedAtMs: number, attempts: number, from: { profileId: string | null, sessionId: string | null }, others?: string[], warnedAtMs?: number, failedAtMs?: number }} OutboxItem */

export class MessageOutbox {
  /**
   * incoming(id): messages the conversation received, [{ text, at }], or null when this engine keeps none that can be read.
   * stateOf(id, text): "free" | "typed" (still in the input) | "shown" (on screen) | "busy" (it works, or someone types) |
   * "menu" (only its person can go on) | "stopped".
   * send(id, text, isInInput): types it again. currentId(id): the agent's id now, null when it is gone.
   * @param {{ file: string, incoming: (id: string) => Promise<{ text: string, at: number | null }[] | null>, stateOf: (id: string, text: string) => Promise<string>, send: (id: string, text: string, isInInput: boolean) => Promise<any>, currentId?: (id: string) => string | null, ownerOf?: (id: string) => string | null, onBlocked?: (item: OutboxItem) => any, onFailed?: (item: OutboxItem, reason: string) => any, isPaused?: () => boolean, now?: () => number, wait?: (ms: number) => Promise<any> }} deps
   */
  constructor({ file, incoming, stateOf, send, currentId = (id) => id, ownerOf = () => null, onBlocked = () => {}, onFailed = () => {}, isPaused = () => false, now = () => Date.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
    this.file = file;
    this.incoming = incoming;
    this.stateOf = stateOf;
    this.send = send;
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
    /** @type {NodeJS.Timeout | null} */ this.timer = null;
    /** @type {Promise<void> | null} */ this.running = null;
  }

  async load() {
    const value = await readJsonFile(this.file, []);
    this.items = [...(Array.isArray(value) ? value : []).filter((item) => item?.id && item.sessionId && item.text), ...this.items];
    return this;
  }

  /** Resolves once what is waiting is on disk. */
  saved() { return this.written; }

  #save() {
    const write = this.written.catch(() => {}).then(() => writeJsonAtomic(this.file, this.items));
    this.written = write;
    write.catch(swallow("message-outbox.save", { repeatMs: HOURLY }));
    return write;
  }

  /** Synchronous, so that two sends keep their order. @param {string} sessionId @param {string} text @param {{ profileId?: string | null, sessionId?: string | null } | null} [sender] who hears about it if it cannot go; the owner of the agent by default @returns {OutboxItem | null} */
  add(sessionId, text, sender = null) {
    if (!leavesTrace(text)) return null;
    const item = { id: crypto.randomUUID(), sessionId, text, atMs: this.now(), typedAtMs: 0, attempts: 0, from: { profileId: sender?.profileId || this.ownerOf(sessionId), sessionId: sender?.sessionId || null } };
    this.items.push(item);
    this.active.add(item.id);
    void this.#save();
    return item;
  }

  /** The keys were sent. @param {OutboxItem | null} item */
  typed(item) {
    if (!item) return;
    this.active.delete(item.id);
    if (!this.items.includes(item)) return;
    item.typedAtMs = this.now();
    item.attempts += 1;
    void this.#save();
  }

  /** Left for the next pass: it could not be typed now. @param {OutboxItem | null} item */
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

  #find(sessionId, text) { return this.items.find((item) => item.sessionId === sessionId && item.text.trim() === String(text || "").trim()); }

  /** It is being typed by this server. @param {string} sessionId @param {string} text */
  isTyping(sessionId, text) { const item = this.#find(sessionId, text); return Boolean(item && this.active.has(item.id)); }

  /** An open app has just typed it again: this server waits its turn. @param {string} sessionId @param {string} text */
  touch(sessionId, text) { const item = this.#find(sessionId, text); if (item) this.typed(item); }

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
    for (const other of this.items) if (other !== item && other.sessionId === item.sessionId && other.text === item.text) other.others = [...(other.others || []), key(found)];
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
      // One message at a time per agent, oldest first: they keep their order.
      if (item.failedAtMs || seen.has(item.sessionId) || !this.items.includes(item)) continue;
      seen.add(item.sessionId);
      await this.#warn(item).catch(swallow("message-outbox.warn", { repeatMs: HOURLY }));
      if (this.active.has(item.id)) continue;
      await this.#follow(item).catch(swallow("message-outbox.item", { repeatMs: HOURLY }));
    }
    const kept = this.items.filter((item) => this.now() - item.atMs < 2 * KEEP_MS);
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
    if (this.now() - item.atMs > KEEP_MS) return this.#fail(item, "too old");
    const id = this.currentId(item.sessionId);
    if (!id) return this.#fail(item, "the agent is gone");
    if (item.typedAtMs) {
      const arrived = await this.#arrived(item, id);
      if (arrived) return undefined;
      if (arrived === null) return this.remove(item);
    }
    if (item.typedAtMs && this.now() - item.typedAtMs < RETRY_MS[Math.min(item.attempts, RETRY_MS.length) - 1]) return undefined;
    const state = await this.stateOf(id, item.text);
    // The person stopped the agent: what goes back to work is theirs to decide.
    if (state === "stopped") return item.typedAtMs ? this.remove(item) : undefined;
    if (state === "busy" || state === "menu") return undefined;
    if (state === "shown" && item.typedAtMs) return this.now() - item.typedAtMs > SHOWN_IS_ENOUGH_MS ? this.remove(item) : undefined;
    if (item.attempts > RETRY_MS.length) return this.#fail(item, "the agent never took it");
    this.active.add(item.id);
    try {
      await this.send(id, item.text, state === "typed");
      logEvent("warn", "message_sent_again", { sessionId: id, attempt: item.attempts + 1 });
    } finally {
      this.typed(item);
    }
    return this.settle(item).then(() => undefined);
  }

  /** @param {OutboxItem} item @param {string} reason */
  async #fail(item, reason) {
    item.failedAtMs = this.now();
    void this.#save();
    logEvent("error", "message_undelivered", { sessionId: item.sessionId, reason });
    await this.onFailed(item, reason);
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
