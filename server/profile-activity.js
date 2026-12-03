// SPDX-License-Identifier: AGPL-3.0-only
import { HOURLY, swallow } from "./observability.js";

// Dernière activité par profil. En mémoire à chaque requête, écrite au plus une fois par minute et par profil.
const PERSIST_EVERY_MS = 60_000;

export class ProfileActivity {
  constructor({ store, now = () => Date.now() }) {
    this.store = store;
    this.now = now;
    this.live = new Map();
  }

  touch(profileId, kind = "seen") {
    if (!profileId) return;
    const now = this.now();
    const current = { ...(this.store.get(profileId) || {}), ...(this.live.get(profileId) || {}) };
    const next = { ...current, lastSeenAt: now, ...(kind === "login" ? { lastLoginAt: now, logins: (current.logins || 0) + 1 } : {}) };
    this.live.set(profileId, next);
    const stored = this.store.get(profileId);
    if (kind === "login" || !stored || now - (stored.lastSeenAt || 0) >= PERSIST_EVERY_MS) this.store.set(profileId, next).catch(swallow("profile-activity.save", { repeatMs: HOURLY }));
  }

  get(profileId) {
    return { lastSeenAt: null, lastLoginAt: null, logins: 0, ...(this.store.get(profileId) || {}), ...(this.live.get(profileId) || {}) };
  }

  async forget(profileId) {
    this.live.delete(profileId);
    await this.store.remove(profileId);
  }
}
