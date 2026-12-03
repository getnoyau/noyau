// SPDX-License-Identifier: AGPL-3.0-only
// Sessions de connexion : chaque jeton porte un identifiant de session ; le retirer d'ici déconnecte l'appareil, même si le jeton est encore signé.
import crypto from "node:crypto";
import { HOURLY, swallow } from "./observability.js";

export const SHORT_SESSION_MS = 12 * 3_600_000;
export const REMEMBER_SESSION_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 60_000;
// Un script qui se reconnecte en boucle ne fait pas grossir le fichier sans fin : au-delà, la session la moins récente part.
export const MAX_SESSIONS_PER_PROFILE = 100;
const SESSION_ID = /^[a-f0-9]{32}$/;

// « Firefox · Linux » plutôt que la chaîne complète : assez pour reconnaître un appareil, rien de plus.
export function describeAgent(userAgent = "") {
  const ua = String(userAgent);
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /NoyauApp|Capacitor/i.test(ua) ? "App Noyau" : ua ? "Navigateur" : "Inconnu";
  const system = /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return system ? `${browser} · ${system}` : browser;
}

// Adresse tronquée (dernier octet masqué) : l'admin voit d'où vient une session sans tenir un journal d'IP précises.
export function maskAddress(address = "") {
  const clean = String(address).replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(clean)) return clean.replace(/\.\d+$/, ".x");
  if (clean.includes(":")) return `${clean.split(":").slice(0, 3).join(":")}:…`;
  return clean || "inconnue";
}

export class LoginSessions {
  constructor({ store, now = () => Date.now() }) {
    this.store = store;
    this.now = now;
    this.touched = new Map();
  }

  async create(profileId, { remember = false, userAgent = "", address = "", method = "password", ttlMs = null, device = "" } = {}) {
    await this.prune();
    const id = crypto.randomBytes(16).toString("hex");
    const at = this.now();
    const entry = { profileId, createdAt: at, lastSeenAt: at, expiresAt: at + (ttlMs || (remember ? REMEMBER_SESSION_MS : SHORT_SESSION_MS)), remember: Boolean(remember), device: String(device || "").slice(0, 60) || describeAgent(userAgent), address: maskAddress(address), method };
    await this.store.set(id, entry);
    // Après l'écriture : des connexions simultanées voient toutes les sessions et ne dépassent pas le plafond.
    const own = Object.entries(this.store.all()).filter(([key, value]) => value.profileId === profileId && key !== id)
      .sort(([, a], [, b]) => (a.lastSeenAt || 0) - (b.lastSeenAt || 0));
    for (const [oldId] of own.slice(0, Math.max(0, own.length - MAX_SESSIONS_PER_PROFILE + 1))) await this.revoke(oldId);
    return { id, ...entry };
  }

  // Session valide pour ce profil ; l'activité est notée au plus une fois par minute.
  check(id, profileId) {
    if (!SESSION_ID.test(String(id || ""))) return null;
    const entry = this.store.get(id);
    if (!entry || entry.profileId !== profileId || entry.expiresAt <= this.now()) return null;
    const at = this.now();
    if (at - (this.touched.get(id) || entry.lastSeenAt || 0) > TOUCH_EVERY_MS) {
      this.touched.set(id, at);
      this.store.set(id, { ...entry, lastSeenAt: at }).catch(swallow("login-sessions.last-seen", { repeatMs: HOURLY }));
    }
    return { id, ...entry };
  }

  list(profileId = null) {
    const at = this.now();
    return Object.entries(this.store.all())
      .filter(([, entry]) => entry.expiresAt > at && (!profileId || entry.profileId === profileId))
      .map(([id, entry]) => ({ id, ...entry }))
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  async revoke(id) {
    if (!this.store.get(id)) return false;
    await this.store.remove(id);
    this.touched.delete(id);
    return true;
  }

  // Toutes les sessions d'un compte, sauf éventuellement celle d'où vient la demande. Renvoie le nombre retiré.
  async revokeProfile(profileId, { except = null } = {}) {
    let count = 0;
    for (const [id, entry] of Object.entries(this.store.all())) {
      if (entry.profileId !== profileId || id === except) continue;
      await this.store.remove(id);
      this.touched.delete(id);
      count += 1;
    }
    return count;
  }

  async prune() {
    const at = this.now();
    for (const [id, entry] of Object.entries(this.store.all())) if (entry.expiresAt <= at) { await this.store.remove(id); this.touched.delete(id); }
  }
}
