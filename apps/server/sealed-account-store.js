// SPDX-License-Identifier: AGPL-3.0-only
// Per-profile provider accounts kept in one JSON file; tokens are sealed at rest and never leave the server.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { RateLimiter } from "./gateway-store.js";
import { providerError } from "./git-provider-api.js";
import { SecretBox, writePrivate } from "./secret-box.js";

const VALIDATIONS_PER_MINUTE = 6;
const TOKEN_RE = /^[\x21-\x7e]{8,400}$/;

export class SealedAccountStore {
  // `idPrefix` names the account ids (`<prefix>-<16 hex>`); subclasses refine `valid()` for loaded entries.
  constructor({ dir, fetchFn, lookup, allowPrivate = () => false, now = () => Date.now() }, idPrefix) {
    Object.assign(this, { dir, fetchFn, lookup, allowPrivate, now, idPrefix });
    this.idRe = new RegExp(`^${idPrefix}-[a-f0-9]{16}$`);
    this.file = path.join(dir, "accounts.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    this.limiter = new RateLimiter({ now });
    this.accounts = [];
    this.queue = Promise.resolve();
  }

  valid(item) {
    return this.idRe.test(item?.id) && Boolean(item.profileId);
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.accounts = Array.isArray(data?.accounts) ? data.accounts.filter((item) => this.valid(item)) : [];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  save() {
    const run = this.queue.catch(() => {}).then(() => writePrivate(this.file, `${JSON.stringify({ accounts: this.accounts }, null, 2)}\n`));
    this.queue = run;
    return run;
  }

  view(account) {
    if (!account) return null;
    const { tokenSealed: _sealed, ...rest } = account;
    return rest;
  }

  clientOptions() {
    return { fetchFn: this.fetchFn, lookup: this.lookup, allowPrivate: Boolean(this.allowPrivate()) };
  }

  readToken(profileId, input) {
    if (!profileId) throw providerError("Profile required.", 401);
    const token = String(input.token || "").trim();
    if (!TOKEN_RE.test(token)) throw providerError("Invalid token.");
    return token;
  }

  // Each provider validation spends one of the profile's attempts; call it once the input is known to be well formed.
  throttle(profileId) {
    const gate = this.limiter.take(profileId, VALIDATIONS_PER_MINUTE);
    if (!gate.ok) throw Object.assign(providerError("Too many attempts: try again in a minute.", 429), { retryAfter: gate.retryAfter });
  }

  // Common fields of a stored account; `existing` keeps its id and creation date.
  record(profileId, token, existing, fields) {
    return {
      id: existing?.id || `${this.idPrefix}-${crypto.randomBytes(8).toString("hex")}`,
      profileId, ...fields,
      hint: `••••${token.slice(-4)}`, tokenSealed: this.box.seal(token),
      createdAt: existing?.createdAt || this.now(), updatedAt: this.now(),
    };
  }

  async drop(account) {
    this.accounts = this.accounts.filter((item) => item !== account);
    await this.save();
    return this.view(account);
  }

  async removeProfile(profileId) {
    const before = this.accounts.length;
    this.accounts = this.accounts.filter((item) => item.profileId !== profileId);
    if (this.accounts.length !== before) await this.save();
    return before - this.accounts.length;
  }
}
