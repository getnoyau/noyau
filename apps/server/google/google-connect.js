// SPDX-License-Identifier: AGPL-3.0-only
// Per-member Google account linking with the instance's own Google Cloud OAuth client.
// The client secret and every refresh token are sealed at rest (SecretBox); access tokens live in memory only.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SecretBox, writePrivate } from "../secret-box.js";
import { GOOGLE_CONNECTOR_IDS, wantedGoogleScopes } from "../../../packages/shared/google-connectors.js";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_CALLBACK_PATH = "/api/google/oauth/callback";
// Desktop-app clients may redirect to any loopback port: Google then shows an unreachable page whose address the member pastes.
export const DESKTOP_REDIRECT_URI = "http://127.0.0.1:8765/";
const CLIENT_TYPES = ["web", "desktop"];
const STATE_TTL_MS = 15 * 60_000;
const REFRESH_MARGIN_MS = 60_000;
const CLIENT_ID = /^[\w.-]{8,200}\.apps\.googleusercontent\.com$/;

const fail = (message, statusCode = 400, code = undefined) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const base64Url = (buffer) => buffer.toString("base64url");

export const defaultConnectors = () => Object.fromEntries(GOOGLE_CONNECTOR_IDS.map((id) => [id, { enabled: true, write: false }]));

function cleanConnectors(raw, current = defaultConnectors()) {
  const next = {};
  for (const id of GOOGLE_CONNECTOR_IDS) {
    const before = current[id] || { enabled: true, write: false };
    const patch = raw?.[id] || {};
    const enabled = typeof patch.enabled === "boolean" ? patch.enabled : before.enabled;
    const write = typeof patch.write === "boolean" ? patch.write : before.write;
    next[id] = { enabled, write: enabled && write };
  }
  return next;
}

// The id_token comes straight from Google's token endpoint over TLS: its claims are read, not re-verified (OIDC Core 3.1.3.7).
function idTokenEmail(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : "";
  } catch { return ""; }
}

export class GoogleConnect {
  constructor({ dir, fetchFn = globalThis.fetch, now = () => Date.now() }) {
    Object.assign(this, { dir, fetchFn, now });
    this.file = path.join(dir, "google.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    this.config = null;
    this.accounts = {};
    this.pending = new Map();
    this.tokens = new Map();
    this.queue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.config = data?.config && typeof data.config === "object" ? data.config : null;
      this.accounts = data?.accounts && typeof data.accounts === "object" ? data.accounts : {};
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  save() {
    const run = this.queue.catch(() => {}).then(() => writePrivate(this.file, `${JSON.stringify({ config: this.config, accounts: this.accounts }, null, 2)}\n`));
    this.queue = run;
    return run;
  }

  configured() {
    return Boolean(this.config?.clientId && this.config.clientSecretSealed);
  }

  // One address registered at Google for every member, whatever address each one opens Noyau with.
  redirectUri(origin) {
    return this.config?.clientType === "desktop" ? DESKTOP_REDIRECT_URI : `${this.config?.redirectOrigin || origin}${GOOGLE_CALLBACK_PATH}`;
  }

  adminConfig(origin) {
    const config = this.config || {};
    return {
      configured: this.configured(),
      clientId: config.clientId || "",
      hasClientSecret: Boolean(config.clientSecretSealed),
      clientType: config.clientType || "web",
      testing: config.testing !== false,
      redirectOrigin: config.redirectOrigin || origin,
      webRedirectUri: `${config.redirectOrigin || origin}${GOOGLE_CALLBACK_PATH}`,
      desktopRedirectUri: DESKTOP_REDIRECT_URI,
      linkedAccounts: Object.values(this.accounts).filter((account) => account.refreshSealed).length,
      updatedAt: config.updatedAt || null,
    };
  }

  async saveConfig({ clientId, clientSecret, clearClientSecret = false, clientType, testing, redirectOrigin } = {}) {
    const next = { ...(this.config || {}) };
    if (redirectOrigin !== undefined) {
      let url;
      try { url = new URL(String(redirectOrigin)); } catch { throw fail("The public address must be a full https:// address."); }
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw fail("Google only accepts an https:// address (or localhost).");
      next.redirectOrigin = url.origin;
    }
    if (clientId !== undefined) {
      const id = String(clientId || "").trim();
      if (id && !CLIENT_ID.test(id)) throw fail("This is not a Google OAuth client ID (it ends with .apps.googleusercontent.com).");
      if (id !== next.clientId) this.tokens.clear();
      next.clientId = id;
    }
    if (clientType !== undefined) {
      if (!CLIENT_TYPES.includes(clientType)) throw fail("Unknown client type.");
      next.clientType = clientType;
    }
    if (typeof testing === "boolean") next.testing = testing;
    const secret = String(clientSecret || "").trim();
    if (secret) next.clientSecretSealed = this.box.seal(secret.slice(0, 500));
    else if (clearClientSecret) delete next.clientSecretSealed;
    next.updatedAt = new Date(this.now()).toISOString();
    this.config = next;
    await this.save();
  }

  account(profileId) {
    return this.accounts[profileId] || null;
  }

  connectors(profileId) {
    return cleanConnectors(null, this.accounts[profileId]?.connectors || defaultConnectors());
  }

  status(profileId) {
    const account = this.accounts[profileId];
    const linked = Boolean(account?.refreshSealed);
    return {
      configured: this.configured(),
      clientType: this.config?.clientType || "web",
      testing: this.config?.testing !== false,
      account: linked ? { email: account.email || "", connectedAt: account.connectedAt || null, scopes: account.scopes || [], needsReconnect: Boolean(account.needsReconnect) } : null,
      connectors: this.connectors(profileId),
      codeProjects: linked ? this.codeProjects(profileId) : [],
      lastUsed: account?.lastUsed || {},
      missingScopes: linked ? this.missingScopes(profileId) : [],
    };
  }

  // The projects whose sign-in codes may be typed from this mailbox: chosen for this address, void once another one is linked.
  codeProjects(profileId) {
    const { email, codes } = this.accounts[profileId] || {};
    return codes?.email && codes.email === email ? codes.projectIds : [];
  }

  mailboxOf(profileId, projectId) {
    const { account, connectors } = this.status(profileId);
    return account?.email && !account.needsReconnect && connectors.gmail.enabled && this.codeProjects(profileId).includes(projectId) ? account.email : null;
  }

  async setCodeProjects(profileId, projectIds) {
    const account = this.accounts[profileId];
    if (!account?.refreshSealed || !account.email) throw fail("Link a Google account first.", 409);
    account.codes = { email: account.email, projectIds };
    await this.save();
    return this.status(profileId);
  }

  // Scopes the preferences need that Google has not granted yet: the member must consent again.
  missingScopes(profileId) {
    const granted = new Set(this.accounts[profileId]?.scopes || []);
    return wantedGoogleScopes(this.connectors(profileId)).filter((scope) => !granted.has(scope));
  }

  async setConnectors(profileId, patch) {
    const current = this.accounts[profileId] || {};
    this.accounts[profileId] = { ...current, connectors: cleanConnectors(patch, current.connectors || defaultConnectors()) };
    await this.save();
    return { ...this.status(profileId), consentNeeded: Boolean(this.accounts[profileId].refreshSealed) && this.missingScopes(profileId).length > 0 };
  }

  prunePending() {
    const cutoff = this.now() - STATE_TTL_MS;
    for (const [state, item] of this.pending) if (item.createdAt < cutoff) this.pending.delete(state);
  }

  startConnect(profileId, origin) {
    if (!this.configured()) throw fail("Google is not set up on this instance yet. An administrator adds the OAuth client in Administration > Google.", 409);
    this.prunePending();
    const state = base64Url(crypto.randomBytes(24));
    const verifier = base64Url(crypto.randomBytes(32));
    const redirectUri = this.redirectUri(origin);
    const scopes = wantedGoogleScopes(this.connectors(profileId));
    this.pending.set(state, { profileId, verifier, redirectUri, createdAt: this.now() });
    const url = new URL(GOOGLE_AUTH_URL);
    const params = {
      client_id: this.config.clientId, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "),
      state, code_challenge: base64Url(crypto.createHash("sha256").update(verifier).digest()), code_challenge_method: "S256",
      access_type: "offline", include_granted_scopes: "true", prompt: "consent",
    };
    const email = this.accounts[profileId]?.email;
    if (email) params.login_hint = email;
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return { authorizeUrl: url.href, mode: this.config.clientType === "desktop" ? "paste" : "redirect", redirectUri, scopes };
  }

  // Desktop clients: the member pastes the address Google redirected the browser to.
  async finishPasted(profileId, raw) {
    let url;
    try { url = new URL(String(raw || "").trim()); } catch { throw fail("Paste the full address shown in the browser's address bar."); }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) throw fail("This is not the address Google sent the browser back to (it starts with http://127.0.0.1).");
    const error = url.searchParams.get("error");
    if (error) throw fail(`Google refused the connection: ${error}.`);
    return this.completeConnect({ profileId, state: url.searchParams.get("state"), code: url.searchParams.get("code") });
  }

  async tokenRequest(params) {
    const body = new URLSearchParams({ client_id: this.config.clientId, ...params });
    const secret = this.box.open(this.config.clientSecretSealed);
    if (secret) body.set("client_secret", secret);
    const response = await this.fetchFn(GOOGLE_TOKEN_URL, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, json };
  }

  async completeConnect({ profileId = null, state, code }) {
    this.prunePending();
    const pending = this.pending.get(String(state || ""));
    // The state is single-use and bound to the member who started. The redirect may land in another browser
    // (the phone app opens Google outside), so the state alone names the member; a pasted address must match.
    if (!pending || (profileId && pending.profileId !== profileId)) throw fail("This sign-in expired or belongs to another session. Start again from Settings > Connections.");
    this.pending.delete(state);
    profileId = pending.profileId;
    if (!code) throw fail("Google did not return an authorization code.");
    const exchanged = await this.tokenRequest({ grant_type: "authorization_code", code: String(code), redirect_uri: pending.redirectUri, code_verifier: pending.verifier });
    if (!exchanged.ok || !exchanged.json.access_token) throw fail(`Google refused the code: ${exchanged.json.error_description || exchanged.json.error || `HTTP ${exchanged.status}`}.`, 502);
    const current = this.accounts[profileId] || {};
    const refresh = exchanged.json.refresh_token ? String(exchanged.json.refresh_token) : "";
    if (!refresh && !current.refreshSealed) throw fail("Google did not grant offline access. Remove Noyau from your Google account's third-party access, then connect again.", 502);
    const now = new Date(this.now()).toISOString();
    this.accounts[profileId] = {
      ...current,
      connectors: current.connectors || defaultConnectors(),
      email: idTokenEmail(exchanged.json.id_token) || current.email || "",
      refreshSealed: refresh ? this.box.seal(refresh) : current.refreshSealed,
      scopes: String(exchanged.json.scope || "").split(/\s+/).filter(Boolean),
      connectedAt: current.refreshSealed && !refresh ? current.connectedAt : now,
      updatedAt: now,
      needsReconnect: false,
    };
    this.cacheToken(profileId, exchanged.json);
    await this.save();
    return this.status(profileId);
  }

  cacheToken(profileId, json) {
    const seconds = Number(json.expires_in) || 3600;
    this.tokens.set(profileId, { token: String(json.access_token), expiresAt: this.now() + seconds * 1000 });
  }

  // A valid access token for the member's account; refreshed with the sealed refresh token when close to expiry.
  async accessToken(profileId) {
    const account = this.accounts[profileId];
    if (!account?.refreshSealed) throw fail("No Google account is connected for this member. Connect one in Settings > Connections.", 409, "google_not_connected");
    if (account.needsReconnect) throw fail("Google no longer accepts this connection. Reconnect the account in Settings > Connections.", 409, "google_reconnect");
    const cached = this.tokens.get(profileId);
    if (cached && cached.expiresAt - REFRESH_MARGIN_MS > this.now()) return cached.token;
    if (!this.configured()) throw fail("Google is not set up on this instance anymore.", 409);
    const refreshed = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: this.box.open(account.refreshSealed) });
    if (!refreshed.ok || !refreshed.json.access_token) {
      if (refreshed.json.error === "invalid_grant") {
        this.accounts[profileId] = { ...account, needsReconnect: true };
        await this.save();
        throw fail("Google no longer accepts this connection (revoked, or the consent screen is in testing and expired after 7 days). Reconnect it in Settings > Connections.", 409, "google_reconnect");
      }
      throw fail(`Google token refresh failed: ${refreshed.json.error_description || refreshed.json.error || `HTTP ${refreshed.status}`}.`, 502);
    }
    if (refreshed.json.scope) this.accounts[profileId] = { ...account, scopes: String(refreshed.json.scope).split(/\s+/).filter(Boolean) };
    this.cacheToken(profileId, refreshed.json);
    return refreshed.json.access_token;
  }

  async touch(profileId, connectorId) {
    const account = this.accounts[profileId];
    if (!account) return;
    account.lastUsed = { ...(account.lastUsed || {}), [connectorId]: new Date(this.now()).toISOString() };
    await this.save();
  }

  // Revokes at Google (best effort: the token may already be dead), then forgets the account; preferences stay.
  async disconnect(profileId) {
    const account = this.accounts[profileId];
    if (!account?.refreshSealed) return { revoked: false };
    let revoked = false;
    try {
      const response = await this.fetchFn(GOOGLE_REVOKE_URL, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: this.box.open(account.refreshSealed) }).toString(), signal: AbortSignal.timeout(15_000),
      });
      revoked = response.ok;
    } catch { revoked = false; }
    this.tokens.delete(profileId);
    this.accounts[profileId] = { connectors: account.connectors || defaultConnectors() };
    await this.save();
    return { revoked };
  }

  // Profile deleted: its Google grant goes with it.
  async removeProfile(profileId) {
    if (!this.accounts[profileId]) return;
    await this.disconnect(profileId);
    delete this.accounts[profileId];
    await this.save();
  }
}
