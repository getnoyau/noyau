// SPDX-License-Identifier: AGPL-3.0-only
// Pins and thread order are personal: the owner's stay in the session metadata, every other viewer keeps their own here.
import fs from "node:fs/promises";
import path from "node:path";

export const PIN_FIELDS = ["favorite", "threadRank"];

// Keyed by agentId so a pin survives an engine switch (new session id, same agent).
export const pinKey = (sessionId, metadata = {}) => String(metadata.agentId || sessionId);

export class ThreadPinStore {
  constructor(file) { this.file = file; this.value = {}; }

  async load() {
    try { this.value = JSON.parse(await fs.readFile(this.file, "utf8")) || {}; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    return this;
  }

  // Owner (or ownerless legacy session): the metadata itself; anyone else: their own entry, unpinned by default.
  view(profileId, sessionId, metadata = {}) {
    if (!metadata.profileId || metadata.profileId === profileId) return { favorite: Boolean(metadata.favorite), threadRank: metadata.threadRank ?? null };
    const entry = this.value[profileId]?.[pinKey(sessionId, metadata)] || {};
    return { favorite: Boolean(entry.favorite), threadRank: entry.threadRank ?? null };
  }

  async set(profileId, sessionId, metadata, changes) {
    const key = pinKey(sessionId, metadata);
    const next = { ...this.view(profileId, sessionId, metadata), ...Object.fromEntries(PIN_FIELDS.filter((field) => field in changes).map((field) => [field, changes[field]])) };
    const own = { ...(this.value[profileId] || {}) };
    if (!next.favorite && next.threadRank == null) delete own[key];
    else own[key] = { favorite: Boolean(next.favorite), threadRank: next.threadRank ?? null };
    this.value = { ...this.value, [profileId]: own };
    if (!Object.keys(own).length) delete this.value[profileId];
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, `${JSON.stringify(this.value, null, 2)}\n`, { mode: 0o600 });
  }
}
