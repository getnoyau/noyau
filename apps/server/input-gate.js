// SPDX-License-Identifier: AGPL-3.0-only
// Draft in progress in an agent: automatic messages (inter-agent, modules, retries)
// wait for the user to send their prompt, otherwise they would stick to its text and go out with it.
export class InputGate {
  constructor({ idleMs = 90_000, settleMs = 1_500, pollMs = 500, now = () => Date.now(), onChange = null } = {}) {
    this.idleMs = idleMs;
    this.settleMs = settleMs;
    this.pollMs = pollMs;
    this.now = now;
    this.onChange = onChange;
    this.drafts = new Map();
    this.waiting = new Map();
  }

  // User typing: draft=true while text is in progress, false once sent or cleared.
  typed(id, draft) {
    this.drafts.set(id, { draft: Boolean(draft), at: this.now() });
  }

  busy(id) {
    const entry = this.drafts.get(id);
    if (!entry) return false;
    const age = this.now() - entry.at;
    if (entry.draft) return age < this.idleMs;
    // Right after a send, let the agent take the prompt before slipping in another.
    return age < this.settleMs;
  }

  // Text typed in its terminal and not sent, however long ago.
  hasDraft(id) {
    return Boolean(this.drafts.get(id)?.draft);
  }

  pending(id) {
    return this.waiting.get(id) || 0;
  }

  async waitFree(id, { maxMs = 30 * 60_000 } = {}) {
    if (!this.busy(id)) return;
    this.#count(id, 1);
    try {
      const deadline = this.now() + maxMs;
      while (this.busy(id) && this.now() < deadline) await new Promise((resolve) => { setTimeout(resolve, this.pollMs); });
    } finally {
      this.#count(id, -1);
    }
  }

  #count(id, delta) {
    const next = Math.max(0, this.pending(id) + delta);
    if (next) this.waiting.set(id, next);
    else this.waiting.delete(id);
    this.onChange?.(id, next);
  }
}

// Classifies an input: text in progress or finished prompt (Enter, Ctrl-C, Ctrl-U).
export function draftAfterInput(data) {
  const text = String(data ?? "");
  if (!text) return null;
  // Focus, mouse, terminal replies and arrows: not text typing, must not hold back messages.
  if (/^(?:\x1b\[[0-9;?<>]*[A-Za-z~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bO[A-Za-z]|\x1b\[M[\s\S]{3})+$/.test(text)) return null;
  if (/[\r\n]$/.test(text) || text === "\x03" || text === "\x15") return false;
  return true;
}
