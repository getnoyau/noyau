// SPDX-License-Identifier: AGPL-3.0-only
// Connected GitHub/GitLab accounts. Each belongs to one profile; tokens are sealed at rest and never leave the server.
import { GITHUB_WEB, isGithubCom, providerClient, providerError } from "./git-provider-api.js";
import { normalizeServerUrl } from "./git-url-guard.js";
import { SealedAccountStore } from "./sealed-account-store.js";

const GIT_PROVIDERS = ["github", "gitlab"];
const MAX_ACCOUNTS_PER_PROFILE = 20;

// GitLab defaults to gitlab.com; GitHub to github.com unless a GitHub Enterprise Server address is given. Same address rules for both.
function serverBase(provider, value, allowPrivate) {
  const typed = String(value || "").trim();
  if (provider === "gitlab") return normalizeServerUrl(typed || "https://gitlab.com", { allowPrivate });
  if (!typed) return GITHUB_WEB;
  const base = normalizeServerUrl(typed, { allowPrivate });
  if (isGithubCom(base) || /^https:\/\/api\.github\.com$/i.test(base)) return GITHUB_WEB;
  return base;
}

export class GitAccountStore extends SealedAccountStore {
  constructor(options) {
    super(options, "gitacct");
  }

  valid(item) {
    return super.valid(item) && GIT_PROVIDERS.includes(item.provider);
  }

  list(profileId) {
    return this.accounts.filter((account) => account.profileId === profileId).map((account) => this.view(account));
  }

  hosts() { return [...new Set(this.accounts.map((account) => account.host?.split(":")[0]).filter(Boolean))]; }

  // Another profile's account reads as missing, so its existence is not revealed.
  owned(profileId, id) {
    const account = this.accounts.find((item) => item.id === id && item.profileId === profileId);
    if (!account) throw providerError("Git account not found.", 404);
    return account;
  }

  // Server-side only: the token goes to provider calls and git child processes, never into a response.
  client(profileId, id) {
    const account = this.owned(profileId, id);
    const token = this.box.open(account.tokenSealed);
    if (!token) throw providerError("Could not read the token. Reconnect this account.", 409);
    return { account, token, api: providerClient(account, token, this.clientOptions()) };
  }

  async add(profileId, input = {}) {
    const provider = String(input.provider || "");
    const token = this.readToken(profileId, input);
    if (!GIT_PROVIDERS.includes(provider)) throw providerError("Choose GitHub or GitLab.");
    const baseUrl = serverBase(provider, input.baseUrl, Boolean(this.allowPrivate()));
    if (this.list(profileId).length >= MAX_ACCOUNTS_PER_PROFILE) throw providerError(`At most ${MAX_ACCOUNTS_PER_PROFILE} accounts.`);
    this.throttle(profileId);
    const user = await providerClient({ provider, baseUrl }, token, this.clientOptions()).user();
    const existing = this.accounts.find((item) => item.profileId === profileId && item.provider === provider && item.baseUrl === baseUrl && item.login === user.login);
    const account = this.record(profileId, token, existing, { provider, baseUrl, host: new URL(baseUrl).host, login: user.login, name: user.name });
    this.accounts = existing ? this.accounts.map((item) => (item === existing ? account : item)) : [...this.accounts, account];
    await this.save();
    return this.view(account);
  }

  async remove(profileId, id) {
    return this.drop(this.owned(profileId, id));
  }
}
