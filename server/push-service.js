// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import webpush from "web-push";

// Browser push services only: any other endpoint would make Noyau send HTTPS requests wherever a client asks.
const PUSH_HOSTS = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);
const PUSH_HOST_SUFFIXES = [".notify.windows.com", ".push.apple.com"];
export function pushEndpointAllowed(endpoint) {
  let url;
  try { url = new URL(String(endpoint)); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export class PushService {
  constructor({ dataDir, subject = process.env.NOYAU_PUSH_SUBJECT || "", defaultProfileId = null }) {
    this.defaultProfileId = defaultProfileId;
    this.keysFile = path.join(dataDir, "vapid.json");
    this.subscriptionsFile = path.join(dataDir, "push-subscriptions.json");
    this.subject = subject;
    this.keys = null;
    this.subscriptions = [];
    this.queue = Promise.resolve();
  }

  async load() {
    try {
      this.keys = JSON.parse(await fs.readFile(this.keysFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.keys = webpush.generateVAPIDKeys();
      await this.write(this.keysFile, this.keys);
    }

    try {
      this.subscriptions = JSON.parse(await fs.readFile(this.subscriptionsFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    // Contact sent to push services: env, then vapid.json "subject", then a placeholder.
    this.subject = this.subject || this.keys.subject || "mailto:noyau@example.com";
    webpush.setVapidDetails(this.subject, this.keys.publicKey, this.keys.privateKey);
  }

  publicKey() {
    return this.keys.publicKey;
  }

  // Un appareil appartient a un profil: les alertes d'un compte ne partent jamais sur le telephone de l'autre.
  async subscribe(subscription, profileId = null, deviceId = null) {
    if (!this.valid(subscription)) throw Object.assign(new Error("Abonnement push invalide."), { statusCode: 400 });
    const owner = profileId || this.defaultProfileId;
    const entry = { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth }, profileId: owner, deviceId: deviceId || null };
    const existing = this.subscriptions.findIndex((item) => item.endpoint === subscription.endpoint);
    // An endpoint is no proof of ownership: knowing another account's endpoint must not divert its alerts.
    if (existing >= 0 && (this.subscriptions[existing].profileId || this.defaultProfileId) !== owner) throw Object.assign(new Error("Cet appareil reçoit déjà les alertes d'un autre compte : désactive-les d'abord depuis ce compte."), { statusCode: 409 });
    if (existing >= 0) this.subscriptions[existing] = entry;
    else this.subscriptions.push(entry);
    await this.persist();
  }

  devices(profileId = null, deviceId = null) {
    // No recipient means the primary profile, never every account: legacy entries without an owner must not leak to others.
    const owner = profileId || this.defaultProfileId;
    const scoped = owner ? this.subscriptions.filter((item) => (item.profileId || this.defaultProfileId) === owner) : [];
    // Un appareil est aux commandes: les alertes ne partent que sur celui-la.
    return deviceId ? scoped.filter((item) => item.deviceId === deviceId) : scoped;
  }

  // With a profile, only that account's device is dropped: an endpoint is no proof of ownership.
  async unsubscribe(endpoint, profileId = null) {
    const owner = profileId || null;
    this.subscriptions = this.subscriptions.filter((item) => item.endpoint !== endpoint || (owner && (item.profileId || this.defaultProfileId) !== owner));
    await this.persist();
  }

  async send(payload, profileId = null, deviceId = null) {
    const expired = new Set();
    const results = await Promise.allSettled(
      this.devices(profileId, deviceId).filter((subscription) => pushEndpointAllowed(subscription.endpoint)).map(async (subscription) => {
        try {
          await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
          return true;
        } catch (error) {
          if (error.statusCode === 404 || error.statusCode === 410) {
            expired.add(subscription.endpoint);
            return false;
          }
          else throw error;
        }
      }),
    );
    if (expired.size) {
      this.subscriptions = this.subscriptions.filter((item) => !expired.has(item.endpoint));
      await this.persist();
    }
    const failures = results.filter((result) => result.status === "rejected");
    if (failures.length && failures.length === results.length) {
      const error = failures[0].reason;
      // The push service's reply is never echoed back to the client.
      throw new Error(`Push refusé${error?.statusCode ? ` (${error.statusCode})` : ""}.`);
    }
    return results.filter((result) => result.status === "fulfilled" && result.value).length;
  }

  valid(subscription) {
    return Boolean(
      subscription &&
      typeof subscription.endpoint === "string" &&
      subscription.endpoint.length < 4096 &&
      pushEndpointAllowed(subscription.endpoint) &&
      typeof subscription.keys?.p256dh === "string" &&
      typeof subscription.keys?.auth === "string" &&
      subscription.keys.p256dh.length < 512 &&
      subscription.keys.auth.length < 512,
    );
  }

  async persist() {
    this.queue = this.queue.then(() => this.write(this.subscriptionsFile, this.subscriptions));
    return this.queue;
  }

  async write(file, value) {
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporary, file);
  }
}
