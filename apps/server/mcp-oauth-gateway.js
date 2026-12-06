// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const STATE_TTL_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 12_000;

function base64Url(buffer) {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function assertSafeOAuthUrl(raw, label) {
  let url;
  try { url = new URL(String(raw || "")); } catch { throw new Error(`Invalid ${label} URL.`); }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error(`${label} must use HTTPS.`);
  }
  return url;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

// Discovers OAuth 2.1 metadata for a remote MCP server (RFC 9728 protected-resource -> RFC 8414 auth server).
export async function discoverMcpOAuth(serverUrl) {
  const target = assertSafeOAuthUrl(serverUrl, "MCP endpoint");
  let authOrigin = target.origin;
  let scopesSupported = [];

  const resourceMeta = await fetchJson(`${target.origin}/.well-known/oauth-protected-resource`).catch(() => null);
  if (resourceMeta?.ok && resourceMeta.json) {
    const authServer = Array.isArray(resourceMeta.json.authorization_servers) ? resourceMeta.json.authorization_servers[0] : null;
    if (authServer) {
      authOrigin = assertSafeOAuthUrl(authServer, "authorization server").origin;
    }
    if (Array.isArray(resourceMeta.json.scopes_supported)) {
      scopesSupported = resourceMeta.json.scopes_supported.filter((s) => typeof s === "string");
    }
  }

  const serverMeta = await fetchJson(`${authOrigin}/.well-known/oauth-authorization-server`).catch(() => null);
  const oidcMeta = !serverMeta?.ok ? await fetchJson(`${authOrigin}/.well-known/openid-configuration`).catch(() => null) : null;
  const meta = serverMeta?.ok ? serverMeta.json : (oidcMeta?.ok ? oidcMeta.json : null);
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
    throw new Error("OAuth discovery failed: server does not expose /.well-known/oauth-authorization-server metadata.");
  }

  return {
    authorizationEndpoint: assertSafeOAuthUrl(meta.authorization_endpoint, "authorization_endpoint").href,
    tokenEndpoint: assertSafeOAuthUrl(meta.token_endpoint, "token_endpoint").href,
    registrationEndpoint: meta.registration_endpoint ? assertSafeOAuthUrl(meta.registration_endpoint, "registration_endpoint").href : null,
    scopes: scopesSupported.length ? scopesSupported : (Array.isArray(meta.scopes_supported) ? meta.scopes_supported.slice(0, 8) : []),
  };
}

// Manages PKCE OAuth 2.1 browser authorization and private token storage for remote MCP servers.
export class McpOAuthManager {
  constructor(tokensFile) {
    this.tokensFile = tokensFile;
    this.tokens = new Map();
    this.pending = new Map();
  }

  async load() {
    try {
      const parsed = JSON.parse(await fs.readFile(this.tokensFile, "utf8"));
      if (parsed && typeof parsed === "object") {
        for (const [id, entry] of Object.entries(parsed)) {
          if (entry && typeof entry === "object") this.tokens.set(id, entry);
        }
      }
    } catch { /* no tokens saved yet */ }
  }

  async save() {
    const data = Object.fromEntries(this.tokens.entries());
    await fs.mkdir(path.dirname(this.tokensFile), { recursive: true });
    await fs.writeFile(this.tokensFile, JSON.stringify(data, null, 2), { mode: 0o600 });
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
    await this.save();
  }

  prunePending() {
    const cutoff = Date.now() - STATE_TTL_MS;
    for (const [key, item] of this.pending.entries()) {
      if (item.createdAt < cutoff) this.pending.delete(key);
    }
  }

  async startAuthorization({ serverId, serverUrl, origin, clientId = "" }) {
    this.prunePending();
    const meta = await discoverMcpOAuth(serverUrl);
    const redirectUri = `${assertSafeOAuthUrl(origin, "origin").origin}/api/mcp-servers/oauth/callback`;

    let resolvedClientId = String(clientId || "").trim();
    let resolvedClientSecret = "";
    const existing = this.tokens.get(serverId);
    if (!resolvedClientId && existing?.clientId) {
      resolvedClientId = existing.clientId;
      resolvedClientSecret = existing.clientSecret || "";
    }
    if (!resolvedClientId && meta.registrationEndpoint) {
      const reg = await fetchJson(meta.registrationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client_name: "Noyau MCP Gateway",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      });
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

    const exchanged = await fetchJson(pending.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
    });
    if (!exchanged.ok || !exchanged.json?.access_token) {
      const detail = exchanged.json?.error_description || exchanged.json?.error || `HTTP ${exchanged.status}`;
      throw new Error(`Token exchange failed: ${detail}`);
    }

    const expiresInSec = Number(exchanged.json.expires_in);
    const expiresAt = Number.isFinite(expiresInSec) && expiresInSec > 0
      ? new Date(Date.now() + expiresInSec * 1000).toISOString()
      : null;

    this.tokens.set(pending.serverId, {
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
