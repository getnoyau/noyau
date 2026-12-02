// SPDX-License-Identifier: AGPL-3.0-only
// Connected GitHub/GitLab accounts. Each belongs to one profile; tokens are sealed at rest and never leave the server.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { RateLimiter } from "./gateway-store.js";
import { GITHUB_WEB, isGithubCom, providerClient, providerError } from "./git-provider-api.js";
import { normalizeServerUrl } from "./git-url-guard.js";
import { SecretBox, writePrivate } from "./secret-box.js";

export const GIT_PROVIDERS = ["github", "gitlab"];
const MAX_ACCOUNTS_PER_PROFILE = 20;
const VALIDATIONS_PER_MINUTE = 6;
const TOKEN_RE = /^[\x21-\x7e]{8,400}$/;
const ID_RE = /^gitacct-[a-f0-9]{16}$/;

export const tokenHint = (token) => `••••${String(token).slice(-4)}`;

// GitLab defaults to gitlab.com; GitHub to github.com unless a GitHub Enterprise Server address is given. Same address rules for both.
function serverBase(provider, value, allowPrivate) {
  const typed = String(value || "").trim();
  if (provider === "gitlab") return normalizeServerUrl(typed || "https://gitlab.com", { allowPrivate });
  if (!typed) return GITHUB_WEB;
  const base = normalizeServerUrl(typed, { allowPrivate });
  if (isGithubCom(base) || /^https:\/\/api\.github\.com$/i.test(base)) return GITHUB_WEB;
  return base;
}

export class GitAccountStore {
  constructor({ dir, fetchFn, lookup, allowPrivate = () => false, now = () => Date.now() }) {
    this.dir = dir;
    this.file = path.join(dir, "accounts.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    this.fetchFn = fetchFn;
    this.lookup = lookup;
    this.allowPrivate = allowPrivate;
    this.limiter = new RateLimiter({ now });
    this.now = now;
    this.accounts = [];
    this.queue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.accounts = Array.isArray(data?.accounts) ? data.accounts.filter((item) => ID_RE.test(item?.id) && GIT_PROVIDERS.includes(item.provider) && item.profileId) : [];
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

  list(profileId) {
    return this.accounts.filter((account) => account.profileId === profileId).map((account) => this.view(account));
  }

  // Another profile's account reads as missing, so its existence is not revealed.
  owned(profileId, id) {
    const account = this.accounts.find((item) => item.id === id && item.profileId === profileId);
    if (!account) throw providerError("Compte Git introuvable.", 404);
    return account;
  }

  clientOptions() {
    return { fetchFn: this.fetchFn, lookup: this.lookup, allowPrivate: Boolean(this.allowPrivate()) };
  }

  // Server-side only: the token goes to provider calls and git child processes, never into a response.
  client(profileId, id) {
    const account = this.owned(profileId, id);
    const token = this.box.open(account.tokenSealed);
    if (!token) throw providerError("Jeton illisible : reconnecte ce compte.", 409);
    return { account, token, api: providerClient(account, token, this.clientOptions()) };
  }

  async add(profileId, input = {}) {
    if (!profileId) throw providerError("Profil requis.", 401);
    const provider = String(input.provider || "");
    if (!GIT_PROVIDERS.includes(provider)) throw providerError("Choisis GitHub ou GitLab.");
    const token = String(input.token || "").trim();
    if (!TOKEN_RE.test(token)) throw providerError("Jeton invalide.");
    const baseUrl = serverBase(provider, input.baseUrl, Boolean(this.allowPrivate()));
    if (this.list(profileId).length >= MAX_ACCOUNTS_PER_PROFILE) throw providerError(`${MAX_ACCOUNTS_PER_PROFILE} comptes au plus.`);
    const gate = this.limiter.take(profileId, VALIDATIONS_PER_MINUTE);
    if (!gate.ok) throw Object.assign(providerError("Trop d'essais : réessaie dans une minute.", 429), { retryAfter: gate.retryAfter });
    const user = await providerClient({ provider, baseUrl }, token, this.clientOptions()).user();
    const existing = this.accounts.find((item) => item.profileId === profileId && item.provider === provider && item.baseUrl === baseUrl && item.login === user.login);
    const account = {
      id: existing?.id || `gitacct-${crypto.randomBytes(8).toString("hex")}`,
      profileId, provider, baseUrl, host: new URL(baseUrl).host, login: user.login, name: user.name,
      hint: tokenHint(token), tokenSealed: this.box.seal(token),
      createdAt: existing?.createdAt || this.now(), updatedAt: this.now(),
    };
    this.accounts = existing ? this.accounts.map((item) => (item === existing ? account : item)) : [...this.accounts, account];
    await this.save();
    return this.view(account);
  }

  async remove(profileId, id) {
    const account = this.owned(profileId, id);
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
