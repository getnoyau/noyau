// SPDX-License-Identifier: AGPL-3.0-only
// Invitations à usage unique : seul le hachage du code est gardé, le code n'est montré qu'une fois à l'admin.
import crypto from "node:crypto";

export const INVITATION_TTL_MS = 7 * 86_400_000;
export const RESET_TTL_MS = 86_400_000;
const hash = (code) => crypto.createHash("sha256").update(String(code)).digest("hex");

export class Invitations {
  constructor({ store, now = () => Date.now() }) {
    this.store = store;
    this.now = now;
  }

  // Une seule invitation vivante par profil : en recréer une annule la précédente.
  // kind « reset » : lien de réinitialisation du mot de passe, même usage unique.
  async create(profileId, { createdBy = null, ttlMs = INVITATION_TTL_MS, kind = "invite" } = {}) {
    await this.revoke(profileId);
    const code = crypto.randomBytes(18).toString("base64url");
    const expiresAt = this.now() + ttlMs;
    const cleanKind = kind === "reset" ? "reset" : "invite";
    await this.store.set(hash(code), { profileId, kind: cleanKind, createdBy, createdAt: this.now(), expiresAt });
    return { code, kind: cleanKind, expiresAt };
  }

  peek(code) {
    if (typeof code !== "string" || code.length < 16 || code.length > 64) return null;
    const entry = this.store.get(hash(code));
    return entry && entry.expiresAt > this.now() ? entry : null;
  }

  async consume(code) {
    const entry = this.peek(code);
    if (!entry) return null;
    await this.store.remove(hash(code));
    return entry;
  }

  pending(profileId) {
    const entry = Object.values(this.store.all()).find((item) => item.profileId === profileId && item.expiresAt > this.now());
    return entry ? { kind: entry.kind || "invite", expiresAt: entry.expiresAt, createdAt: entry.createdAt } : null;
  }

  async revoke(profileId) {
    for (const [key, entry] of Object.entries(this.store.all())) if (entry.profileId === profileId || entry.expiresAt <= this.now()) await this.store.remove(key);
  }
}
