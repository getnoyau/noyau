// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A text pasted into a CLI that has not drawn it, or whose Enter was swallowed. An empty input proves nothing: a busy
// CLI reads its keys later, all at once. The text is not pasted again until there is proof that it was lost. While the
// CLI draws nothing, nothing else is typed to that agent either.
import { inputHolds, inputIsEmpty, inputRegion } from "./submit-confirm.js";

/** The CLI redraws and the text does not show for this long: what follows no longer waits behind it. */
const ASIDE_MS = 20_000;
/** At rest with an empty input for this long, after a turn ended or with none: the text will not come any more. */
const AFTER_TURN_MS = 5_000;
const AT_REST_MS = 60_000;
const DIMMED = /\x1b\[2m[^\x1b]*/g;
const COLLAPSED_ALONE = /^\[(?:Pasted [^\]]*|\+\d+ lignes?)\]$/i;
const squash = (value) => String(value).replace(/\s+/g, "");

/**
 * isAside: still waiting for its proof, but no longer ahead of anything. isDraft: the person's own text is in the input.
 * @typedef {{ text: string, pastedAtMs: number, panePid: number, screen: string | null, unshownSinceMs: number, restSinceMs: number, isRedrawn: boolean, isAside: boolean, isDraft: boolean, isEntered: boolean, isSent: boolean, confirmation?: any, onEnter?: () => unknown, onLost?: () => unknown }} PendingPaste */
/** @typedef {{ isAtRest?: (id: string) => Promise<boolean>, hasEndedTurnSince?: (id: string, sinceMs: number) => Promise<boolean>, hasArrived?: (id: string, text: string, sinceMs: number) => Promise<boolean>, hasDraft?: (id: string) => boolean }} PasteProof */

export class PendingPastes {
  /**
   * screen: captured with its colours, never from a cache. panePid: 0 when unknown. proof: what the server knows of the
   * agent; without it, only an empty input and a relaunch speak.
   * @param {{ screen: (id: string) => Promise<string>, panePid?: (id: string) => Promise<number>, proof?: () => PasteProof, now?: () => number }} deps
   */
  constructor({ screen, panePid = async () => 0, proof = () => ({}), now = () => Date.now() }) {
    this.screen = screen;
    this.panePid = panePid;
    this.proof = proof;
    this.now = now;
    /** Oldest first. @type {Map<string, PendingPaste[]>} */ this.entries = new Map();
  }

  /** @param {string} id @returns {PendingPaste[]} */
  list(id) { return [...(this.entries.get(id) || [])]; }

  /** Something is ahead of `text`: a paste not set aside, or `text` itself. @param {string} id @param {string} [text] */
  holds(id, text) { return this.list(id).some((entry) => !entry.isAside || entry.text === text); }

  /** @param {string} id @param {string} [text] */
  get(id, text) { return this.list(id).find((entry) => (text === undefined ? !entry.isAside : entry.text === text)); }

  /** @param {string} id @param {{ text: string, pastedAtMs?: number, panePid?: number, screen?: string | null, isEntered?: boolean, onEnter?: () => unknown, onLost?: () => unknown }} paste @returns {PendingPaste} */
  note(id, { text, pastedAtMs = this.now(), panePid = 0, screen = null, isEntered = false, onEnter, onLost }) {
    const entry = { text, pastedAtMs, panePid, screen, unshownSinceMs: pastedAtMs, restSinceMs: 0, isRedrawn: false, isAside: false, isDraft: false, isEntered, isSent: false, onEnter, onLost };
    this.entries.set(id, [...this.list(id).filter((other) => other.text !== text), entry]);
    return entry;
  }

  /** @param {string} id @param {string} [text] only this one */
  forget(id, text) {
    const left = text === undefined ? [] : this.list(id).filter((entry) => entry.text !== text);
    if (left.length) this.entries.set(id, left);
    else this.entries.delete(id);
  }

  /**
   * "arrived": the input holds the text, Enter is next. "done": it left the input for the agent. "lost": proof that it
   * never will, it may be pasted again. "waiting": nothing tells yet. "done" and "lost" forget it.
   * @param {string} id @param {PendingPaste} entry @returns {Promise<"arrived" | "done" | "lost" | "waiting">}
   */
  async resolve(id, entry) {
    const styled = String(await this.screen(id).catch(() => "") || "");
    const { isAtRest = async () => true, hasEndedTurnSince = async () => false, hasDraft = () => false } = this.proof();
    const isDraft = hasDraft(id);
    entry.isDraft = false;
    if (inputHolds(styled, entry.text)) {
      entry.restSinceMs = 0;
      // The person typed in the same input: Enter would send their words with ours.
      const region = inputRegion(styled.replace(DIMMED, "")).trim();
      if (isDraft && squash(region) !== squash(entry.text) && !COLLAPSED_ALONE.test(region)) { entry.isDraft = true; return "waiting"; }
      return "arrived";
    }
    // Sent by the person themselves, or read and answered before anyone looked.
    if (await this.#isThere(id, entry)) return this.#end(id, entry, "done");
    const pid = await this.panePid(id).catch(() => 0);
    if (entry.panePid && pid && pid !== entry.panePid) return this.#end(id, entry, "lost");
    const isEmpty = inputIsEmpty(styled);
    if (!isEmpty && !isDraft) { entry.unshownSinceMs = 0; entry.restSinceMs = 0; return "waiting"; }
    entry.isDraft = !isEmpty;
    // Enter was pressed on it and the input is empty: it went.
    if (isEmpty && entry.isEntered) return this.#end(id, entry, "done");
    entry.unshownSinceMs ||= this.now();
    if (entry.screen === null) entry.screen = styled;
    entry.isRedrawn ||= styled !== entry.screen;
    entry.isAside ||= entry.isRedrawn && this.now() - entry.unshownSinceMs >= ASIDE_MS;
    if (!isEmpty || !await isAtRest(id)) { entry.restSinceMs = 0; return "waiting"; }
    entry.restSinceMs ||= this.now();
    const rested = this.now() - entry.restSinceMs;
    if (rested < AFTER_TURN_MS || (rested < AT_REST_MS && !await hasEndedTurnSince(id, entry.pastedAtMs))) return "waiting";
    return this.#end(id, entry, "lost");
  }

  async #isThere(id, entry) { return Boolean(await this.proof().hasArrived?.(id, entry.text, entry.pastedAtMs)); }

  async #end(id, entry, state) {
    this.forget(id, entry.text);
    if (state === "lost") await entry.onLost?.();
    return state;
  }
}
