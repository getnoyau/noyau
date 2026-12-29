// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";
import { assertPublicHost, guardedFetch } from "./git-url-guard.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { open, seal } from "./vault.js";

// Derived from the signing key: master-key-rotation.js carries the tokens over when it changes.
export const mcpOAuthSecretKey = (secret) => crypto.createHash("sha256").update(`mcp-oauth:${secret}`).digest();
export const MCP_OAUTH_CALLBACK_PATH = "/api/mcp-servers/oauth/callback";
const STATE_TTL_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 12_000;
const MAX_ANSWER_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_DETAIL_CHARS = 200;

function base64Url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function assertSafeOAuthUrl(raw, label) {
  let url;
  try { url = new URL(String(raw || "")); } catch { throw new Error(`Invalid ${label} URL.`); }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) {
    throw new Error(`${label} must use HTTPS.`);
  }
  return url;
}

const isLoopback = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

// Every address after the first comes from the remote server: only the MCP server the administrator typed may be on the
// local network, along with its own host, so that its metadata cannot make Noyau call the router or a local service.
function mayBeLocal(serverUrl, url) {
  const server = new URL(serverUrl);
  return url.hostname === server.hostname || (isLoopback(server) && isLoopback(url));
}

async function assertReachable(serverUrl, raw, label, { lookup } = {}) {
  const url = assertSafeOAuthUrl(raw, label);
  await assertPublicHost(url.hostname, { allowPrivate: mayBeLocal(serverUrl, url), ...(lookup ? { lookup } : {}) });
  return url;
}

async function readCapped(response) {
  const chunks = []; let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new Error("OAuth server answer too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Redirects are followed for reads only, and each one is checked like the first address: a code or a secret never follows one.
async function fetchJson(serverUrl, raw, options = {}, network = {}) {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let url = assertSafeOAuthUrl(raw, "OAuth address");
  for (let hop = 0; ; hop += 1) {
    const response = await guardedFetch(url, { ...options, redirect: "manual", signal }, { ...network, allowPrivate: mayBeLocal(serverUrl, url), maxBytes: MAX_ANSWER_BYTES });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (location && !options.method && hop < MAX_REDIRECTS) {
      await response.body?.cancel();
      url = assertSafeOAuthUrl(new URL(location, url), "OAuth redirect");
      continue;
    }
    const text = await readCapped(response);
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { ok: response.ok, status: response.status, json };
  }
}

// Discovers OAuth 2.1 metadata for a remote MCP server (RFC 9728 protected-resource -> RFC 8414 auth server).
export async function discoverMcpOAuth(serverUrl, network = {}) {
  const target = assertSafeOAuthUrl(serverUrl, "MCP endpoint");
  let authOrigin = target.origin;
  let scopesSupported = [];

  const resourceMeta = await fetchJson(serverUrl, `${target.origin}/.well-known/oauth-protected-resource`, {}, network).catch(() => null);
  if (resourceMeta?.ok && resourceMeta.json) {
    const authServer = Array.isArray(resourceMeta.json.authorization_servers) ? resourceMeta.json.authorization_servers[0] : null;
    if (authServer) {
      authOrigin = (await assertReachable(serverUrl, authServer, "authorization server", network)).origin;
    }
    if (Array.isArray(resourceMeta.json.scopes_supported)) {
      scopesSupported = resourceMeta.json.scopes_supported.filter((s) => typeof s === "string");
    }
  }

  const serverMeta = await fetchJson(serverUrl, `${authOrigin}/.well-known/oauth-authorization-server`, {}, network).catch(() => null);
  const oidcMeta = !serverMeta?.ok ? await fetchJson(serverUrl, `${authOrigin}/.well-known/openid-configuration`, {}, network).catch(() => null) : null;
  const meta = serverMeta?.ok ? serverMeta.json : (oidcMeta?.ok ? oidcMeta.json : null);
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
    throw new Error("OAuth discovery failed: server does not expose /.well-known/oauth-authorization-server metadata.");
  }

  return {
    authorizationEndpoint: (await assertReachable(serverUrl, meta.authorization_endpoint, "authorization_endpoint", network)).href,
    tokenEndpoint: (await assertReachable(serverUrl, meta.token_endpoint, "token_endpoint", network)).href,
    registrationEndpoint: meta.registration_endpoint ? (await assertReachable(serverUrl, meta.registration_endpoint, "registration_endpoint", network)).href : null,
    scopes: scopesSupported.length ? scopesSupported : (Array.isArray(meta.scopes_supported) ? meta.scopes_supported.slice(0, 8) : []),
  };
}

// Manages PKCE OAuth 2.1 browser authorization and private token storage for remote MCP servers.
export class McpOAuthManager {
  /** network: { lookup, fetchFn } injected by the tests. */
  constructor(tokensFile, secret, { network = {} } = {}) {
    this.tokensFile = tokensFile;
    this.key = mcpOAuthSecretKey(secret);
    this.network = network;
    this.tokens = new Map();
    this.pending = new Map();
  }

  async load({ onAside } = {}) {
    const parsed = await readJsonFile(this.tokensFile, {}, { onUnreadable: "aside", onAside });
    let hasPlainEntry = false;
    for (const [id, entry] of Object.entries(parsed || {})) {
      if (!entry || typeof entry !== "object") continue;
      if (!entry.sealed) { hasPlainEntry = true; this.tokens.set(id, entry); continue; }
      try { this.tokens.set(id, open(this.key, entry.sealed)); } catch { /* sealed with another key: sign in again */ }
    }
    // Tokens saved in clear by an earlier version are sealed at the first start.
    if (hasPlainEntry) await this.save();
  }

  async save() {
    await writeJsonAtomic(this.tokensFile, Object.fromEntries([...this.tokens].map(([id, entry]) => [id, { sealed: seal(this.key, entry) }])));
  }

  // Public metadata only: never return accessToken or refreshToken to API callers.
  status(serverId) {
    const entry = this.tokens.get(serverId);
    if (!entry) return { connected: false, expiresAt: null, scope: null, updatedAt: null };
    return {
      connected: Boolean(entry.accessToken || entry.refreshToken),
      expiresAt: entry.expiresAt || null,
      scope: entry.scope || null,
      updatedAt: entry.updatedAt || null,
    };
  }

  async disconnect(serverId) {
    this.tokens.delete(serverId);
    for (const [state, item] of this.pending) if (item.serverId === serverId) this.pending.delete(state);
    await this.save();
  }

  /** A sign-in ends without a code: true when `state` is one Noyau started, which is then used up. */
  abandon(state) {
    this.prunePending();
    return this.pending.delete(String(state || ""));
  }

  prunePending() {
    const cutoff = Date.now() - STATE_TTL_MS;
    for (const [key, item] of this.pending.entries()) {
      if (item.createdAt < cutoff) this.pending.delete(key);
    }
  }

  async startAuthorization({ serverId, serverUrl, origin, clientId = "" }) {
    this.prunePending();
    const meta = await discoverMcpOAuth(serverUrl, this.network);
    const redirectUri = `${assertSafeOAuthUrl(origin, "origin").origin}${MCP_OAUTH_CALLBACK_PATH}`;

    let resolvedClientId = String(clientId || "").trim();
    let resolvedClientSecret = "";
    const existing = this.tokens.get(serverId);
    // The client id and secret were given by one server: another address registers again.
    if (!resolvedClientId && existing?.clientId && keepsStoredKey(existing.serverUrl, serverUrl)) {
      resolvedClientId = existing.clientId;
      resolvedClientSecret = existing.clientSecret || "";
    }
    if (!resolvedClientId && meta.registrationEndpoint) {
      const reg = await fetchJson(serverUrl, meta.registrationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client_name: "Noyau MCP Gateway",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      }, this.network);
      if (reg.ok && reg.json?.client_id) {
        resolvedClientId = String(reg.json.client_id);
        resolvedClientSecret = reg.json.client_secret ? String(reg.json.client_secret) : "";
      }
    }
    if (!resolvedClientId) {
      throw new Error("Dynamic OAuth client registration is not supported by this MCP server; provide a Client ID first.");
    }

    const state = base64Url(crypto.randomBytes(24));
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest());

    this.pending.set(state, {
      serverId,
      serverUrl,
      redirectUri,
      tokenEndpoint: meta.tokenEndpoint,
      clientId: resolvedClientId,
      clientSecret: resolvedClientSecret,
      codeVerifier,
      createdAt: Date.now(),
    });

    const authUrl = new URL(meta.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", resolvedClientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("resource", serverUrl);
    if (meta.scopes.length) authUrl.searchParams.set("scope", meta.scopes.join(" "));

    return { authorizeUrl: authUrl.href, redirectUri };
  }

  async completeAuthorization({ state, code }) {
    this.prunePending();
    const pending = this.pending.get(String(state || ""));
    if (!pending) throw new Error("OAuth state expired or invalid. Restart sign-in from Settings.");
    this.pending.delete(state);

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: String(code || ""),
      redirect_uri: pending.redirectUri,
      client_id: pending.clientId,
      code_verifier: pending.codeVerifier,
      resource: pending.serverUrl,
    });
    if (pending.clientSecret) body.set("client_secret", pending.clientSecret);

    const exchanged = await fetchJson(pending.serverUrl, pending.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
    }, this.network);
    if (!exchanged.ok || !exchanged.json?.access_token) {
      const detail = exchanged.json?.error_description || exchanged.json?.error || `HTTP ${exchanged.status}`;
      throw new Error(`Token exchange failed: ${String(detail).slice(0, MAX_DETAIL_CHARS)}`);
    }

    const expiresInSec = Number(exchanged.json.expires_in);
    const expiresAt = Number.isFinite(expiresInSec) && expiresInSec > 0
      ? new Date(Date.now() + expiresInSec * 1000).toISOString()
      : null;

    this.tokens.set(pending.serverId, {
      serverUrl: pending.serverUrl,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret || undefined,
      accessToken: String(exchanged.json.access_token),
      refreshToken: exchanged.json.refresh_token ? String(exchanged.json.refresh_token) : undefined,
      scope: exchanged.json.scope ? String(exchanged.json.scope) : null,
      expiresAt,
      updatedAt: new Date().toISOString(),
    });
    await this.save();
    return { serverId: pending.serverId, status: this.status(pending.serverId) };
  }
}
