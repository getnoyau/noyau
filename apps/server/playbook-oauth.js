// SPDX-License-Identifier: AGPL-3.0-only
// OAuth hand-off for playbook access an agent sets up: the agent gets an authorization URL and opens it in the founder's
// Chrome; the founder approves with the brand account; the callback exchanges the code with the client secret from the
// project vault and stores the tokens there. Neither the agent nor the page ever sees a key.
import crypto from "node:crypto";

export const CALLBACK_PATH = "/api/oauth/playbook/callback";
const STATE_TTL_MS = 20 * 60_000;
const MAX_PENDING = 50;

// fields: the access item's field roles each token response value goes to.
export const PROVIDERS = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", clientParam: "client_id", scopeSeparator: " ",
    // offline + consent: Google only returns a refresh token on a consented offline grant.
    extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    read: (body) => ({ token: body.access_token, refresh: body.refresh_token }),
  },
  instagram: {
    authorize: "https://www.instagram.com/oauth/authorize", token: "https://api.instagram.com/oauth/access_token", clientParam: "client_id", scopeSeparator: ",",
    extra: {},
    read: (body) => { const data = Array.isArray(body.data) ? body.data[0] || {} : body; return { token: data.access_token, userId: data.user_id === undefined ? undefined : String(data.user_id) }; },
    // The code gives a one-hour token: swapped at once for the 60-day one the agent renews.
    async longLived(tokens, secret, fetchImpl) {
      const url = `https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(secret)}&access_token=${encodeURIComponent(tokens.token)}`;
      const body = await json(await fetchImpl(url));
      return body.access_token ? { ...tokens, token: body.access_token } : tokens;
    },
  },
  tiktok: {
    authorize: "https://www.tiktok.com/v2/auth/authorize/", token: "https://open.tiktokapis.com/v2/oauth/token/", clientParam: "client_key", scopeSeparator: ",",
    extra: {},
    read: (body) => ({ token: body.access_token, refresh: body.refresh_token, userId: body.open_id }),
  },
};

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const list = (value) => (Array.isArray(value) ? value : []);
const fieldOf = (item, role) => list(item.fields).find((field) => (field.role || "token") === role)?.name || null;

async function json(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) throw fail(`The provider refused the exchange: ${String(body.error_description || body.error?.message || body.error || response.status).slice(0, 200)}`, 502);
  return body;
}

// vault: { useValue(scope, ref, consume), deposit(scope, input, meta) }; redirect(): the absolute callback URL.
export class PlaybookOAuth {
  constructor({ vault, redirect, fetchImpl = fetch, now = () => Date.now(), onConnected = async () => {} }) {
    Object.assign(this, { vault, redirect, fetchImpl, now, onConnected });
    this.pending = new Map();
  }

  async readSecret(scope, item, role, agent) {
    const name = fieldOf(item, role);
    if (!name) throw fail(`${item.service}: no ${role} field in this access.`);
    let value = null;
    await this.vault.useValue(scope, { entry: item.service, name, agent, purpose: "oauth" }, (secret) => { value = secret; });
    return value;
  }

  // The URL to open in the founder's Chrome; the state ties the callback to this run and access, once, for 20 minutes.
  async start({ scope, projectId, runId, item, agent = null }) {
    const provider = PROVIDERS[item.oauth?.provider];
    if (!provider) throw fail("This access has no OAuth connection.", 404);
    const clientId = await this.readSecret(scope, item, "clientId", agent);
    this.sweep();
    const state = crypto.randomBytes(24).toString("base64url");
    const redirectUri = this.redirect();
    this.pending.set(state, { scope, projectId, runId, itemId: item.id, item, redirectUri, agent, at: this.now() });
    const params = new URLSearchParams({ [provider.clientParam]: clientId, redirect_uri: redirectUri, response_type: "code", scope: list(item.oauth.scopes).join(provider.scopeSeparator), state, ...provider.extra });
    return { url: `${provider.authorize}?${params}`, redirectUri, expiresInMinutes: STATE_TTL_MS / 60_000 };
  }

  sweep() {
    const now = this.now();
    for (const [state, entry] of this.pending) if (now - entry.at > STATE_TTL_MS) this.pending.delete(state);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value);
  }

  // Returns the names stored; throws with a plain message the callback page shows.
  async finish({ state, code, error }) {
    this.sweep();
    const entry = this.pending.get(String(state || ""));
    if (!entry) throw fail("This authorization link expired or was already used: ask the agent for a new one.", 400);
    this.pending.delete(state);
    if (error) throw fail(`The authorization was refused (${String(error).slice(0, 100)}).`, 400);
    if (!code) throw fail("No authorization code came back.", 400);
    const { item, scope, redirectUri, agent } = entry;
    const provider = PROVIDERS[item.oauth.provider];
    const clientId = await this.readSecret(scope, item, "clientId", agent);
    const secret = await this.readSecret(scope, item, "clientSecret", agent);
    const form = new URLSearchParams({ [provider.clientParam]: clientId, client_secret: secret, code: String(code), grant_type: "authorization_code", redirect_uri: redirectUri });
    const response = await this.fetchImpl(provider.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form.toString() });
    let tokens = provider.read(await json(response));
    if (!tokens.token) throw fail("The provider sent no access token.", 502);
    if (provider.longLived) tokens = await provider.longLived(tokens, secret, this.fetchImpl);
    const values = {};
    for (const [role, value] of Object.entries(tokens)) {
      const name = fieldOf(item, role);
      if (name && value) values[name] = String(value);
    }
    await this.vault.deposit(scope, { service: item.service, values }, { agent, via: "oauth" });
    await this.onConnected(
      { projectId: entry.projectId, runId: entry.runId, itemId: entry.itemId },
      { accessToken: tokens.token, refreshToken: tokens.refresh, clientId, clientSecret: secret },
    );
    return { service: item.service, stored: Object.keys(values) };
  }
}

// The page the founder's tab lands on: plain, no value, closes nothing by itself.
export function callbackPage({ ok, message }) {
  const escape = (text) => String(text).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Noyau</title>`
    + `<body style="font:16px/1.5 system-ui,sans-serif;background:#0a0d0c;color:#f2f4ef;display:grid;place-items:center;min-height:100vh;margin:0">`
    + `<main style="max-width:420px;padding:24px;text-align:center"><p style="font-size:20px;margin:0 0 8px;color:${ok ? "#b8ff5e" : "#ff8a7a"}">${ok ? "Connected" : "Not connected"}</p>`
    + `<p style="margin:0">${escape(message)}</p></main></body>`;
}
