// SPDX-License-Identifier: AGPL-3.0-only
// A message may reach the server on the live link and by HTTP (a phone whose link drops right after sending).
// Its submitId is typed once, whichever way comes first, also after a restart.
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";

const KEPT_IDS = 500;
const MAX_ID_CHARS = 120;

export class SubmitIds {
  constructor({ file = null } = {}) {
    this.file = file;
    this.accepted = new Set();
    this.pending = new Map();
    this.writing = Promise.resolve();
    if (!file) return;
    try { for (const key of JSON.parse(readFileSync(file, "utf8"))) this.accepted.add(key); } catch { /* first start, or a file cut by a crash */ }
  }

  // Null: this message was already taken. Otherwise the caller types it and reports with keep() and settle().
  async claim(sessionId, submitId) {
    const id = typeof submitId === "string" ? submitId.slice(0, MAX_ID_CHARS) : "";
    if (!id) return { keep: async () => {}, settle: async () => {} };
    const key = `${sessionId} ${id}`;
    // The other way is at work on it: its outcome decides.
    while (this.pending.has(key)) await this.pending.get(key);
    if (this.accepted.has(key)) return null;
    let release;
    this.pending.set(key, new Promise((resolve) => { release = resolve; }));
    let isSettled = false;
    return {
      // Saved in the outbox: a restart types it from there, so a second copy must already be refused.
      keep: () => this.remember(key, true),
      settle: async (isAccepted) => {
        if (isSettled) return;
        isSettled = true;
        await this.remember(key, isAccepted);
        this.pending.delete(key);
        release();
      },
    };
  }

  async remember(key, isAccepted) {
    if (isAccepted === this.accepted.has(key)) return this.writing;
    if (isAccepted) this.accepted.add(key);
    else this.accepted.delete(key);
    while (this.accepted.size > KEPT_IDS) this.accepted.delete(this.accepted.values().next().value);
    if (!this.file) return undefined;
    this.writing = this.writing.then(async () => {
      await fs.writeFile(`${this.file}.tmp`, JSON.stringify([...this.accepted]), { mode: 0o600 });
      await fs.rename(`${this.file}.tmp`, this.file);
    }).catch((error) => console.warn(`Sent message ids not saved: ${error.message}`));
    return this.writing;
  }
}
