// SPDX-License-Identifier: AGPL-3.0-only
// The 3 seconds before an agent's action, during which a person can stop it. The same for the screen and for Noyau for Chrome.
const WINDOW_MS = 3000;
const SLICE_MS = 50;
const MAX_LABEL_CHARS = 120;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class StopWindow {
  // onChange(): the announcement appeared or went away.
  constructor({ now = () => Date.now(), onChange = () => {}, windowMs = WINDOW_MS } = {}) {
    Object.assign(this, { now, onChange, windowMs });
    this.pending = null;
  }

  view() { return this.pending && { label: this.pending.label, untilMs: this.pending.untilMs }; }

  // -> true when the person stopped it. isOver(): the wait makes no sense any more.
  async run(label, isOver = () => false) {
    const pending = { label: String(label || "").slice(0, MAX_LABEL_CHARS), untilMs: this.now() + this.windowMs, cancelled: false };
    this.pending = pending;
    try {
      this.onChange();
      while (this.now() < pending.untilMs && !pending.cancelled && !isOver()) await pause(SLICE_MS);
    } finally { this.pending = null; }
    return pending.cancelled;
  }

  stop() {
    if (!this.pending) return false;
    this.pending.cancelled = true;
    return true;
  }
}
