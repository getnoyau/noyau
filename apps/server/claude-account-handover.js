// SPDX-License-Identifier: AGPL-3.0-only
// Opt-in orchestration only. Never terminate the source until all preconditions
// and the source transcript have been checked. The caller owns spawn/rollback.
export class ClaudeAccountHandover {
  constructor({ connected, blocker, prepare, spawn }) {
    Object.assign(this, { connected, blocker, prepare, spawn });
    this.pending = new Set();
  }

  async switch({ id, session, metadata, targetAccountId = null, extraBlocker = null }) {
    if (this.pending.has(id)) throw new Error("An account switch is already in progress.");
    if (session?.assistant !== "claude") throw new Error("Only Claude agents can switch accounts this way.");
    if ((metadata?.claudeAccountId || null) === targetAccountId) throw new Error("This account is already in use.");
    if (metadata?.autonomy?.enabled) throw new Error("Turn off autonomy before switching accounts.");
    this.pending.add(id);
    try {
      if (targetAccountId && !await this.connected(targetAccountId)) throw new Error("Connecte d'abord ce compte Claude.");
      const firstBlocker = await this.blocker(id) || await extraBlocker?.(id);
      if (firstBlocker) throw new Error(firstBlocker);
      const handover = await this.prepare({ session, metadata });
      if (!handover?.history || !handover?.prompt) throw new Error("History not found. The switch was canceled to preserve the conversation.");
      const finalBlocker = await this.blocker(id) || await extraBlocker?.(id);
      if (finalBlocker) throw new Error(finalBlocker);
      return await this.spawn({ id, session, metadata, targetAccountId, prompt: handover.prompt, extraBlocker });
    } finally { this.pending.delete(id); }
  }
}
