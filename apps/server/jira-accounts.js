// SPDX-License-Identifier: AGPL-3.0-only
// One Jira Cloud site per profile: address, e-mail and API token. The token is sealed at rest and never leaves the server.
import { providerError } from "./git-provider-api.js";
import { normalizeServerUrl } from "./git-url-guard.js";
import { jiraClient } from "./jira-client.js";
import { SealedAccountStore } from "./sealed-account-store.js";

const EMAIL_RE = /^[^\s@"<>]{1,64}@[^\s@"<>]{1,190}$/;

export class JiraAccountStore extends SealedAccountStore {
  constructor(options) {
    super(options, "jiraacct");
  }

  valid(item) {
    return super.valid(item) && Boolean(item.baseUrl);
  }

  get(profileId) {
    return this.view(this.accounts.find((item) => item.profileId === profileId)) || null;
  }

  // Server-side only: the token goes to Jira calls, never into a response.
  client(profileId) {
    const account = this.accounts.find((item) => item.profileId === profileId);
    if (!account) throw providerError("No Jira site connected: add one in task settings.", 404);
    const token = this.box.open(account.tokenSealed);
    if (!token) throw providerError("Could not read the Jira token. Reconnect the site.", 409);
    return { account: this.view(account), api: jiraClient({ baseUrl: account.baseUrl, email: account.email, token, ...this.clientOptions() }) };
  }

  // Connecting again replaces the profile's site: one site per profile.
  async set(profileId, input = {}) {
    const token = this.readToken(profileId, input);
    const baseUrl = normalizeServerUrl(input.baseUrl, { allowPrivate: Boolean(this.allowPrivate()) });
    const email = String(input.email || "").trim();
    if (!EMAIL_RE.test(email)) throw providerError("Invalid email address.");
    this.throttle(profileId);
    const me = await jiraClient({ baseUrl, email, token, ...this.clientOptions() }).myself();
    const existing = this.accounts.find((item) => item.profileId === profileId);
    const account = this.record(profileId, token, existing, { baseUrl, host: new URL(baseUrl).host, email, accountId: me.accountId, displayName: me.displayName });
    this.accounts = [...this.accounts.filter((item) => item.profileId !== profileId), account];
    await this.save();
    return this.view(account);
  }

  async remove(profileId) {
    const account = this.accounts.find((item) => item.profileId === profileId);
    if (!account) throw providerError("No Jira site connected.", 404);
    return this.drop(account);
  }
}
