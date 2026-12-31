// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Watches the calls that wait for a permission, so that this time is not counted as running time.
import { callAskedAbout } from "../../packages/shared/tool-feed.js";
import { rememberWait } from "./call-starts.js";
import { askedAbout } from "./permission-subject.js";

const POLL_MS = 2_000;
// An empty screen is a doubt, not an answer.
const MAX_EMPTY_READS = 5;

/** The open question holds its call: called at each reading of the screen, and once more when the answer leaves. */
export function noteWait(prompt, calls, now = Date.now()) {
  const id = prompt && (askedAbout(prompt, calls)?.callId || callAskedAbout(calls, prompt)?.id);
  const call = id && calls.find((item) => item.id === id);
  if (call) rememberWait(call, now);
}

/** Follows an open question until it closes, even when no page shows it or when it is answered in the terminal. */
export class PermissionWaits {
  constructor({ readPane, readPrompt, readCalls, pollMs = POLL_MS }) {
    this.readPane = readPane;
    this.readPrompt = readPrompt;
    this.readCalls = readCalls;
    this.pollMs = pollMs;
    this.followed = new Set();
  }

  /** @param {string} sessionId */
  follow(sessionId) {
    if (this.followed.has(sessionId)) return;
    this.followed.add(sessionId);
    this.plan(sessionId, 0);
  }

  plan(sessionId, emptyReads) {
    setTimeout(() => {
      this.look(sessionId, emptyReads).catch(() => { this.followed.delete(sessionId); });
    }, this.pollMs).unref();
  }

  async look(sessionId, emptyReads) {
    const pane = await this.readPane(sessionId);
    const prompt = this.readPrompt(pane);
    const empty = pane.trim() ? 0 : emptyReads + 1;
    if (prompt) noteWait(prompt, await this.readCalls(sessionId));
    else if (!empty || empty >= MAX_EMPTY_READS) { this.followed.delete(sessionId); return; }
    this.plan(sessionId, empty);
  }
}
