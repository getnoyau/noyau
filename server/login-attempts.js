// SPDX-License-Identifier: AGPL-3.0-only
// Tentatives de connexion récentes, en mémoire (perdues au redémarrage) : l'admin voit les échecs et les blocages.
import { maskAddress } from "./login-sessions.js";

const OUTCOMES = new Set(["ok", "failed", "blocked"]);

export class LoginAttempts {
  constructor({ limit = 300, now = () => Date.now() } = {}) {
    this.limit = limit;
    this.now = now;
    this.entries = [];
    this.startedAt = now();
  }

  record({ outcome, address = "", identifier = "", method = "password", reason = null }) {
    if (!OUTCOMES.has(outcome)) return null;
    const entry = { at: this.now(), outcome, address: maskAddress(address), identifier: String(identifier || "").slice(0, 80) || null, method, reason };
    this.entries.unshift(entry);
    if (this.entries.length > this.limit) this.entries.length = this.limit;
    return entry;
  }

  list({ limit = 100 } = {}) {
    return this.entries.slice(0, Math.max(1, Math.min(limit, this.limit)));
  }

  // Résumé sur 24 h : réussites, échecs, blocages, adresses distinctes en échec.
  summary(windowMs = 86_400_000) {
    const since = this.now() - windowMs;
    const recent = this.entries.filter((entry) => entry.at >= since);
    const count = (outcome) => recent.filter((entry) => entry.outcome === outcome).length;
    return { ok: count("ok"), failed: count("failed"), blocked: count("blocked"), addresses: new Set(recent.filter((entry) => entry.outcome !== "ok").map((entry) => entry.address)).size, since: this.startedAt };
  }
}
