// SPDX-License-Identifier: AGPL-3.0-only
// Who may run agents on whose subscriptions. Each owner grants each recipient "all" of their subscriptions or a list
// of subscription keys ("claude:<id>", "codex:<id>", "<engine>:<id>", or a machine sign-in such as "codex:primary").
const MAX_KEYS = 200;
const KEY = /^[a-z][\w-]{0,40}(:[\w-]{1,80})?$/;

export class SubscriptionShares {
  /**
   * store: JSON store (get/set) under "grants": { [owner]: { [recipient]: "all" | string[] } }.
   * legacyAll(recipient): the admin's per-member "shared subscription" mode, read as the primary's "all".
   * setLegacyAll(recipient, on): keeps that mode in step when the primary edits the grant here.
   */
  constructor({ store, primaryProfileId, legacyAll = () => false, setLegacyAll = async () => {} }) {
    Object.assign(this, { store, primaryProfileId, legacyAll, setLegacyAll });
  }

  grants() {
    const value = this.store.get("grants");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  // What owner gives recipient: "all", a list of keys, or null.
  grant(owner, recipient) {
    if (!owner || !recipient || owner === recipient) return null;
    if (owner === this.primaryProfileId && this.legacyAll(recipient)) return "all";
    const value = this.grants()[owner]?.[recipient];
    if (value === "all") return "all";
    return Array.isArray(value) && value.length ? value : null;
  }

  allows(owner, recipient, key) {
    if (!owner || !recipient) return false;
    if (owner === recipient) return true;
    const grant = this.grant(owner, recipient);
    return grant === "all" || (Array.isArray(grant) && grant.includes(key));
  }

  // Everyone owner shares with, and how.
  given(owner, people = []) {
    return people.filter((id) => id !== owner).map((id) => ({ profileId: id, grant: this.grant(owner, id) })).filter((entry) => entry.grant);
  }

  // Everyone who shares with recipient, and how.
  received(recipient, people = []) {
    return people.filter((id) => id !== recipient).map((id) => ({ profileId: id, grant: this.grant(id, recipient) })).filter((entry) => entry.grant);
  }

  async set(owner, recipient, value) {
    if (!owner || !recipient || owner === recipient) throw Object.assign(new Error("Choose someone else to share with."), { statusCode: 400 });
    let next;
    if (value === "all") next = "all";
    else if (value === null || (Array.isArray(value) && !value.length)) next = null;
    else if (Array.isArray(value) && value.length <= MAX_KEYS && value.every((key) => typeof key === "string" && KEY.test(key))) next = [...new Set(value)];
    else throw Object.assign(new Error("Invalid subscriptions to share."), { statusCode: 400 });
    const grants = structuredClone(this.grants());
    const mine = grants[owner] || {};
    if (next) mine[recipient] = next; else delete mine[recipient];
    if (Object.keys(mine).length) grants[owner] = mine; else delete grants[owner];
    await this.store.set("grants", grants);
    if (owner === this.primaryProfileId) await this.setLegacyAll(recipient, next === "all");
    return this.grant(owner, recipient);
  }

  // Drops everything a deleted profile gave or received.
  async forget(profileId) {
    const grants = structuredClone(this.grants());
    delete grants[profileId];
    for (const owner of Object.keys(grants)) {
      delete grants[owner][profileId];
      if (!Object.keys(grants[owner]).length) delete grants[owner];
    }
    await this.store.set("grants", grants);
    await this.setLegacyAll(profileId, false);
  }
}
