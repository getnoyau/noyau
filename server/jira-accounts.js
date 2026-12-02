// SPDX-License-Identifier: AGPL-3.0-only
// One Jira Cloud site per profile: address, e-mail and API token. The token is sealed at rest and never leaves the server.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { RateLimiter } from "./gateway-store.js";
import { providerError } from "./git-provider-api.js";
import { normalizeServerUrl } from "./git-url-guard.js";
import { jiraClient } from "./jira-client.js";
import { SecretBox, writePrivate } from "./secret-box.js";

const VALIDATIONS_PER_MINUTE = 6;
const TOKEN_RE = /^[\x21-\x7e]{8,400}$/;
const EMAIL_RE = /^[^\s@"<>]{1,64}@[^\s@"<>]{1,190}$/;
const ID_RE = /^jiraacct-[a-f0-9]{16}$/;

export const tokenHint = (token) => `••••${String(token).slice(-4)}`;

export class JiraAccountStore {
  constructor({ dir, fetchFn, lookup, allowPrivate = () => false, now = () => Date.now() }) {
    this.dir = dir;
    this.file = path.join(dir, "accounts.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    Object.assign(this, { fetchFn, lookup, allowPrivate, now });
    this.limiter = new RateLimiter({ now });
    this.accounts = [];
    this.queue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.accounts = Array.isArray(data?.accounts) ? data.accounts.filter((item) => ID_RE.test(item?.id) && item.profileId && item.baseUrl) : [];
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

  get(profileId) {
    return this.view(this.accounts.find((item) => item.profileId === profileId)) || null;
  }

  clientOptions() {
    return { fetchFn: this.fetchFn, lookup: this.lookup, allowPrivate: Boolean(this.allowPrivate()) };
  }

  // Server-side only: the token goes to Jira calls, never into a response.
  client(profileId) {
    const account = this.accounts.find((item) => item.profileId === profileId);
    if (!account) throw providerError("Aucun site Jira connecté : ajoute-le dans les réglages des tâches.", 404);
    const token = this.box.open(account.tokenSealed);
    if (!token) throw providerError("Jeton Jira illisible : reconnecte le site.", 409);
    return { account: this.view(account), api: jiraClient({ baseUrl: account.baseUrl, email: account.email, token, ...this.clientOptions() }) };
  }

  // Connecting again replaces the profile's site: one site per profile.
  async set(profileId, input = {}) {
    if (!profileId) throw providerError("Profil requis.", 401);
    const baseUrl = normalizeServerUrl(input.baseUrl, { allowPrivate: Boolean(this.allowPrivate()) });
    const email = String(input.email || "").trim();
    if (!EMAIL_RE.test(email)) throw providerError("Adresse e-mail invalide.");
    const token = String(input.token || "").trim();
    if (!TOKEN_RE.test(token)) throw providerError("Jeton invalide.");
    const gate = this.limiter.take(profileId, VALIDATIONS_PER_MINUTE);
    if (!gate.ok) throw Object.assign(providerError("Trop d'essais : réessaie dans une minute.", 429), { retryAfter: gate.retryAfter });
    const me = await jiraClient({ baseUrl, email, token, ...this.clientOptions() }).myself();
    const existing = this.accounts.find((item) => item.profileId === profileId);
    const account = {
      id: existing?.id || `jiraacct-${crypto.randomBytes(8).toString("hex")}`,
      profileId, baseUrl, host: new URL(baseUrl).host, email, accountId: me.accountId, displayName: me.displayName,
      hint: tokenHint(token), tokenSealed: this.box.seal(token),
      createdAt: existing?.createdAt || this.now(), updatedAt: this.now(),
    };
    this.accounts = [...this.accounts.filter((item) => item.profileId !== profileId), account];
    await this.save();
    return this.view(account);
  }

  async remove(profileId) {
    const account = this.accounts.find((item) => item.profileId === profileId);
    if (!account) throw providerError("Aucun site Jira connecté.", 404);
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
