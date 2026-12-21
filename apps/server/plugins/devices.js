// SPDX-License-Identifier: AGPL-3.0-only
// Device tokens of plugins (permission devices): revocable, per plugin and account, kept by Noyau as hashes only.
// The token never reaches the plugin: its routes get ctx.device = { id, profileId, label }.
import crypto from "node:crypto";
import { SessionStore } from "../session-store.js";

export const DEVICE_TTL_MS = 90 * 86_400_000;
export const DEVICE_MAX = 10;
const hashOf = (token) => crypto.createHash("sha256").update(token).digest("hex");

export class PluginDevices {
  constructor({ file, clock = () => Date.now() }) {
    this.store = new SessionStore(file);
    this.clock = clock;
    this.queue = Promise.resolve();
  }

  load() { return this.store.load(); }

  // One write at a time: pairing, revocation and last-use stamps share the same file.
  change(pluginId, update) {
    const work = this.queue.catch(() => {}).then(async () => {
      const list = update(structuredClone(this.store.get(pluginId) || []));
      await this.store.set(pluginId, list);
    });
    this.queue = work;
    return work;
  }

  async add(pluginId, profileId, label = "") {
    if (!profileId) throw Object.assign(new Error("Unknown account."), { statusCode: 401 });
    const token = crypto.randomBytes(32).toString("base64url");
    const device = { id: crypto.randomUUID(), profileId, label: String(label || "").trim().slice(0, 80) || "Appareil", hash: hashOf(token), createdAt: this.clock(), expiresAt: this.clock() + DEVICE_TTL_MS };
    await this.change(pluginId, (list) => {
      const others = list.filter((item) => item.profileId !== profileId);
      const mine = list.filter((item) => item.profileId === profileId);
      return [...others, ...[...mine, device].slice(-DEVICE_MAX)];
    });
    return { id: device.id, token, expiresAt: device.expiresAt };
  }

  list(pluginId, profileId) {
    return (this.store.get(pluginId) || []).filter((item) => item.profileId === profileId).map(({ hash: _hash, ...device }) => device);
  }

  async revoke(pluginId, profileId, id) {
    let found = false;
    await this.change(pluginId, (list) => list.filter((item) => { const match = item.id === id && item.profileId === profileId; found ||= match; return !match; }));
    return found;
  }

  // Account deleted: none of its phones stays paired with any plugin.
  async removeProfile(profileId) {
    for (const [pluginId, list] of Object.entries(this.store.all())) {
      if (list.some((item) => item.profileId === profileId)) await this.change(pluginId, (current) => current.filter((item) => item.profileId !== profileId));
    }
  }

  async removePlugin(pluginId) { await this.store.remove(pluginId); }

  // Former module tokens (hash, profile, expiry) moved as they are, so paired phones keep working.
  async importHashes(pluginId, devices) {
    const valid = devices.filter((item) => /^[0-9a-f]{64}$/.test(String(item?.hash || "")) && item.profileId && Number(item.expiresAt) > this.clock());
    if (!valid.length) return 0;
    await this.change(pluginId, (list) => [...list, ...valid.filter((item) => !list.some((existing) => existing.hash === item.hash)).map((item) => ({
      id: String(item.id || crypto.randomUUID()), profileId: String(item.profileId), label: String(item.label || item.name || "Appareil").slice(0, 80), hash: item.hash, createdAt: Number(item.createdAt) || this.clock(), expiresAt: Number(item.expiresAt),
    }))]);
    return valid.length;
  }

  authenticate(pluginId, token) {
    if (typeof token !== "string" || !token || token.length > 200) return null;
    const hash = Buffer.from(hashOf(token), "hex");
    for (const device of this.store.get(pluginId) || []) {
      if (device.expiresAt > this.clock() && crypto.timingSafeEqual(hash, Buffer.from(device.hash, "hex"))) return { id: device.id, profileId: device.profileId, label: device.label };
    }
    return null;
  }
}
