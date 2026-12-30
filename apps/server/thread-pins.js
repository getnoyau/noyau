// SPDX-License-Identifier: AGPL-3.0-only
// Pins and thread order are personal: the owner's stay in the session metadata, every other viewer keeps their own here.
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

export const PIN_FIELDS = ["favorite", "threadRank"];

// Keyed by agentId so a pin survives an engine switch (new session id, same agent).
const pinKey = (sessionId, metadata = {}) => String(metadata.agentId || sessionId);

export class ThreadPinStore {
  constructor(file) { this.file = file; this.value = {}; }

  async load() {
    this.value = (await readJsonFile(this.file, {})) || {};
    return this;
  }

  // Owner (or ownerless legacy session): the metadata itself; anyone else: their own entry, unpinned by default.
  view(profileId, sessionId, metadata = {}) {
    if (!metadata.profileId || metadata.profileId === profileId) return { favorite: Boolean(metadata.favorite), threadRank: metadata.threadRank ?? null };
    const entry = this.value[profileId]?.[pinKey(sessionId, metadata)] || {};
    return { favorite: Boolean(entry.favorite), threadRank: entry.threadRank ?? null };
  }

  // By its owner or by anyone it is shared with.
  isPinnedByAnyone(sessionId, metadata = {}) {
    return Boolean(metadata.favorite) || Object.values(this.value).some((own) => own[pinKey(sessionId, metadata)]?.favorite);
  }

  async set(profileId, sessionId, metadata, changes) {
    const key = pinKey(sessionId, metadata);
    const next = { ...this.view(profileId, sessionId, metadata), ...Object.fromEntries(PIN_FIELDS.filter((field) => field in changes).map((field) => [field, changes[field]])) };
    const own = { ...(this.value[profileId] || {}) };
    if (!next.favorite && next.threadRank == null) delete own[key];
    else own[key] = { favorite: Boolean(next.favorite), threadRank: next.threadRank ?? null };
    this.value = { ...this.value, [profileId]: own };
    if (!Object.keys(own).length) delete this.value[profileId];
    await writeJsonAtomic(this.file, this.value);
  }
}
