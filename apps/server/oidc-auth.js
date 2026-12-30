// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { parseCookies } from "./cookies.js";
import { SecretBox } from "./secret-box.js";
import { SessionStore } from "./session-store.js";
import { createSessionToken, SESSION_MAX_AGE_SECONDS } from "./security.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";

// Standard OpenID Connect 1.0 SSO (Authorization Code + PKCE S256 + JWKS JWT verification).
// Compatible with Authentik, Keycloak, Google Workspace, Okta, Microsoft Entra ID, Zitadel, Authelia, Pocket ID, GitLab.
const STATE_TTL_MS = 10 * 60 * 1000;
const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const JWKS_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const LINK_REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LINK_REQUESTS_MAX = 50;
const PROVISIONING_MODES = new Set(["existing", "pending", "auto"]);
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const fail = (message, statusCode = 400, code = "oidc-error") => Object.assign(new Error(message), { statusCode, code });

function base64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

function decodeBase64urlJson(segment) {
  try {
    return JSON.parse(Buffer.from(String(segment || ""), "base64url").toString("utf8"));
  } catch {
    throw fail("Invalid OIDC token encoding.", 401, "invalid-token");
  }
}

export function cleanIssuerUrl(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  let parsed;
  try { parsed = new URL(raw); } catch { throw fail("Issuer URL must be a valid HTTPS URL.", 400); }
  const isLoopback = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw fail("Issuer URL must use HTTPS.", 400);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw fail("Issuer URL must not contain credentials, query parameters, or fragments.", 400);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function cleanProviderName(value) {
  const clean = String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  return clean || "SSO";
}

function cleanScopes(value) {
  const parts = String(value || "openid email profile").trim().split(/\s+/).filter(Boolean);
  if (!parts.includes("openid")) parts.unshift("openid");
  return [...new Set(parts)].join(" ").slice(0, 200);
}

function cleanAllowedDomains(value) {
  const rawList = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  const domains = [];
  for (const item of rawList) {
    const clean = String(item || "").trim().toLowerCase().replace(/^@/, "");
    if (!clean) continue;
    if (!DOMAIN_RE.test(clean)) throw fail(`Invalid email domain: ${clean}`, 400);
    if (!domains.includes(clean)) domains.push(clean);
  }
  return domains.slice(0, 50);
}

function verifyJwtSignature(alg, signingInput, signatureBuf, jwk) {
  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const data = Buffer.from(signingInput, "utf8");
  switch (alg) {
    case "RS256": return crypto.verify("sha256", data, publicKey, signatureBuf);
    case "RS384": return crypto.verify("sha384", data, publicKey, signatureBuf);
    case "RS512": return crypto.verify("sha512", data, publicKey, signatureBuf);
    case "PS256": return crypto.verify("sha256", data, { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, signatureBuf);
    case "PS384": return crypto.verify("sha384", data, { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 }, signatureBuf);
    case "PS512": return crypto.verify("sha512", data, { key: publicKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 64 }, signatureBuf);
    case "ES256": return crypto.verify("sha256", data, { key: publicKey, dsaEncoding: "ieee-p1363" }, signatureBuf);
    case "ES384": return crypto.verify("sha384", data, { key: publicKey, dsaEncoding: "ieee-p1363" }, signatureBuf);
    case "ES512": return crypto.verify("sha512", data, { key: publicKey, dsaEncoding: "ieee-p1363" }, signatureBuf);
    case "EdDSA": return crypto.verify(null, data, publicKey, signatureBuf);
    default: throw fail(`Unsupported OIDC JWT signing algorithm: ${alg}`, 401, "unsupported-alg");
  }
}

export function requestOrigin(request) {
  const host = request.host || request.get("host") || "";
  return `${request.protocol}://${host}`;
}

export class OidcAuthService {
  constructor({ dir, profiles, fetchImpl = globalThis.fetch, now = () => Date.now(), onCreated = null, invitations = null }) {
    this.dir = dir;
    this.profiles = profiles;
    this.fetch = fetchImpl;
    this.now = now;
    this.onCreated = onCreated;
    this.invitations = invitations;
    this.configStore = new SessionStore(path.join(dir, "config.json"));
    this.linksStore = new SessionStore(path.join(dir, "links.json"));
    this.requestsStore = new SessionStore(path.join(dir, "link-requests.json"));
    this.box = new SecretBox(path.join(dir, "secret.key"));
    this.pendingStates = new Map();
    this.discoveryCache = null;
    this.jwksCache = null;
  }

  async load() {
    await this.configStore.load();
    await this.linksStore.load();
    await this.requestsStore.load();
    await this.box.load();
  }

  #rawConfig() {
    const stored = this.configStore.get("provider");
    if (!stored || typeof stored !== "object") {
      return {
        enabled: false,
        providerName: "SSO",
        issuer: "",
        clientId: "",
        clientSecretSealed: "",
        scopes: "openid email profile",
        provisioning: "existing",
        allowedDomains: [],
      };
    }
    return {
      enabled: Boolean(stored.enabled),
      providerName: cleanProviderName(stored.providerName),
      issuer: stored.issuer || "",
      clientId: stored.clientId || "",
      clientSecretSealed: stored.clientSecretSealed || "",
      scopes: cleanScopes(stored.scopes),
      provisioning: PROVISIONING_MODES.has(stored.provisioning) ? stored.provisioning : "existing",
      allowedDomains: Array.isArray(stored.allowedDomains) ? stored.allowedDomains : [],
    };
  }

  publicStatus() {
    const config = this.#rawConfig();
    const ready = Boolean(config.enabled && config.issuer && config.clientId);
    return { enabled: ready, providerName: config.providerName };
  }

  adminConfig(origin = "") {
    const config = this.#rawConfig();
    return {
      enabled: config.enabled,
      providerName: config.providerName,
      issuer: config.issuer,
      clientId: config.clientId,
      hasClientSecret: Boolean(config.clientSecretSealed),
      scopes: config.scopes,
      provisioning: config.provisioning,
      allowedDomains: config.allowedDomains,
      callbackUrl: origin ? `${origin}/api/auth/oidc/callback` : "/api/auth/oidc/callback",
    };
  }

  async saveConfig(input = {}) {
    const current = this.#rawConfig();
    const enabled = typeof input.enabled === "boolean" ? input.enabled : current.enabled;
    const providerName = input.providerName !== undefined ? cleanProviderName(input.providerName) : current.providerName;
    const issuer = input.issuer !== undefined ? cleanIssuerUrl(input.issuer) : current.issuer;
    const clientId = input.clientId !== undefined ? String(input.clientId || "").trim().slice(0, 256) : current.clientId;
    const scopes = input.scopes !== undefined ? cleanScopes(input.scopes) : current.scopes;
    const provisioning = input.provisioning !== undefined
      ? (PROVISIONING_MODES.has(input.provisioning) ? input.provisioning : (() => { throw fail("Invalid provisioning mode.", 400); })())
      : current.provisioning;
    const allowedDomains = input.allowedDomains !== undefined ? cleanAllowedDomains(input.allowedDomains) : current.allowedDomains;

    let clientSecretSealed = keepsStoredKey(current.issuer, issuer) ? current.clientSecretSealed : "";
    if (input.clearClientSecret === true || input.clientSecret === null) {
      clientSecretSealed = "";
    } else if (typeof input.clientSecret === "string" && input.clientSecret.trim()) {
      clientSecretSealed = this.box.seal(input.clientSecret.trim());
    }

    if (enabled && (!issuer || !clientId)) {
      throw fail("Issuer URL and Client ID are required to enable OIDC SSO.", 400);
    }

    await this.configStore.set("provider", {
      enabled,
      providerName,
      issuer,
      clientId,
      clientSecretSealed,
      scopes,
      provisioning,
      allowedDomains,
      updatedAt: new Date(this.now()).toISOString(),
    });
    this.discoveryCache = null;
    this.jwksCache = null;
    return this.adminConfig();
  }

  async #fetchJson(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetch(url, { ...options, signal: controller.signal });
      const text = await response.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* handled below */ }
      if (!response.ok) {
        const detail = json?.error_description || json?.error || `HTTP ${response.status}`;
        throw fail(`OIDC provider error: ${detail}`, 502, "provider-error");
      }
      if (!json || typeof json !== "object") throw fail("Invalid JSON from OIDC provider.", 502, "provider-error");
      return json;
    } catch (error) {
      if (error.statusCode) throw error;
      throw fail(`Unable to reach OIDC provider: ${error.message || "network error"}`, 502, "provider-unreachable");
    } finally {
      clearTimeout(timer);
    }
  }

  async discover(issuerOverride = null, { force = false } = {}) {
    const issuer = cleanIssuerUrl(issuerOverride || this.#rawConfig().issuer);
    if (!issuer) throw fail("OIDC issuer is not configured.", 400);
    const now = this.now();
    if (!force && this.discoveryCache && this.discoveryCache.issuer === issuer && this.discoveryCache.expiresAt > now) {
      return this.discoveryCache.doc;
    }
    const doc = await this.#fetchJson(`${issuer}/.well-known/openid-configuration`, {
      headers: { Accept: "application/json" },
    });
    if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
      throw fail("OIDC discovery document is missing required endpoints.", 502, "invalid-discovery");
    }
    const normalizedDocIssuer = String(doc.issuer || "").replace(/\/+$/, "");
    if (normalizedDocIssuer !== issuer) {
      throw fail("OIDC discovery issuer does not match the configured issuer URL.", 502, "issuer-mismatch");
    }
    if (!issuerOverride) {
      this.discoveryCache = { issuer, doc, expiresAt: now + DISCOVERY_TTL_MS };
    }
    return doc;
  }

  async #jwks(jwksUri, { force = false } = {}) {
    const now = this.now();
    if (!force && this.jwksCache && this.jwksCache.uri === jwksUri && this.jwksCache.expiresAt > now) {
      return this.jwksCache.keys;
    }
    const body = await this.#fetchJson(jwksUri, { headers: { Accept: "application/json" } });
    if (!Array.isArray(body.keys) || !body.keys.length) {
      throw fail("OIDC JWKS endpoint returned no signing keys.", 502, "invalid-jwks");
    }
    this.jwksCache = { uri: jwksUri, keys: body.keys, expiresAt: now + JWKS_TTL_MS };
    return body.keys;
  }

  async testConnection(issuerOverride = null) {
    const doc = await this.discover(issuerOverride, { force: true });
    const keys = await this.#jwks(doc.jwks_uri, { force: true });
    return {
      ok: true,
      issuer: doc.issuer,
      authorizationEndpoint: doc.authorization_endpoint,
      tokenEndpoint: doc.token_endpoint,
      jwksKeys: keys.length,
    };
  }

  // Only an invitation opens an account this way: a password reset link stays about the password.
  #invitation(code) {
    const entry = this.invitations?.peek(code);
    return entry && entry.kind !== "reset" && this.profiles.isActive(entry.profileId) ? entry : null;
  }

  async beginLogin({ origin, invitation = null }) {
    const config = this.#rawConfig();
    if (!config.enabled || !config.issuer || !config.clientId) {
      throw fail("OIDC SSO is not enabled on this server.", 404, "oidc-disabled");
    }
    if (invitation && !this.#invitation(invitation)) throw fail("Invalid or expired invitation.", 404, "invitation-expired");
    const doc = await this.discover();
    const now = this.now();
    for (const [key, item] of this.pendingStates) {
      if (item.expiresAt <= now) this.pendingStates.delete(key);
    }
    if (this.pendingStates.size > 500) {
      this.pendingStates.delete(this.pendingStates.keys().next().value);
    }
    const state = base64url(crypto.randomBytes(24));
    const nonce = base64url(crypto.randomBytes(24));
    const codeVerifier = base64url(crypto.randomBytes(32));
    const codeChallenge = base64url(crypto.createHash("sha256").update(codeVerifier).digest());
    const redirectUri = `${origin}/api/auth/oidc/callback`;

    this.pendingStates.set(state, {
      nonce,
      codeVerifier,
      redirectUri,
      issuer: config.issuer,
      invitation,
      expiresAt: now + STATE_TTL_MS,
    });

    const url = new URL(doc.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", config.scopes);
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { authorizeUrl: url.toString(), state };
  }

  async #verifyIdToken(idToken, { expectedIssuer, expectedClientId, expectedNonce, jwksUri }) {
    const parts = String(idToken || "").split(".");
    if (parts.length !== 3) throw fail("Malformed OIDC ID token.", 401, "invalid-token");
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    const header = decodeBase64urlJson(encodedHeader);
    const payload = decodeBase64urlJson(encodedPayload);
    if (!header?.alg || header.alg === "none") throw fail("Unsigned OIDC ID token refused.", 401, "invalid-token");

    const nowSec = Math.floor(this.now() / 1000);
    const skewSec = 60;
    const tokenIssuer = String(payload.iss || "").replace(/\/+$/, "");
    if (tokenIssuer !== expectedIssuer) throw fail("OIDC token issuer mismatch.", 401, "issuer-mismatch");
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(expectedClientId)) throw fail("OIDC token audience mismatch.", 401, "audience-mismatch");
    if (typeof payload.exp !== "number" || payload.exp + skewSec < nowSec) throw fail("OIDC token expired.", 401, "token-expired");
    if (typeof payload.nbf === "number" && payload.nbf - skewSec > nowSec) throw fail("OIDC token not yet valid.", 401, "token-nbf");
    if (payload.nonce !== expectedNonce) throw fail("OIDC token nonce mismatch.", 401, "nonce-mismatch");
    if (typeof payload.sub !== "string" || !payload.sub.trim()) throw fail("OIDC token missing subject.", 401, "missing-sub");

    const sigBuf = Buffer.from(encodedSig, "base64url");
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    let keys = await this.#jwks(jwksUri);
    let candidates = keys.filter((k) => (!k.use || k.use === "sig") && (!header.kid || k.kid === header.kid));
    if (!candidates.length) {
      keys = await this.#jwks(jwksUri, { force: true });
      candidates = keys.filter((k) => (!k.use || k.use === "sig") && (!header.kid || k.kid === header.kid));
    }
    if (!candidates.length) throw fail("No matching OIDC signing key found.", 401, "unknown-kid");

    let verified = false;
    for (const key of candidates) {
      try {
        if (verifyJwtSignature(header.alg, signingInput, sigBuf, key)) { verified = true; break; }
      } catch { /* try next candidate key */ }
    }
    if (!verified) throw fail("OIDC ID token signature verification failed.", 401, "bad-signature");
    return payload;
  }

  async completeLogin({ code, state, error, errorDescription }) {
    if (error) {
      throw fail(String(errorDescription || error).slice(0, 160), 401, "provider-denied");
    }
    const pending = typeof state === "string" ? this.pendingStates.get(state) : null;
    if (pending) this.pendingStates.delete(state);
    if (!pending || pending.expiresAt <= this.now()) {
      throw fail("Sign-in session expired. Try again.", 401, "state-expired");
    }
    if (!code || typeof code !== "string") {
      throw fail("Missing authorization code from OIDC provider.", 400, "missing-code");
    }

    const config = this.#rawConfig();
    if (!config.enabled || config.issuer !== pending.issuer) {
      throw fail("OIDC configuration changed during sign-in. Try again.", 401, "config-changed");
    }

    const doc = await this.discover();
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: pending.redirectUri,
      client_id: config.clientId,
      code_verifier: pending.codeVerifier,
    });
    const clientSecret = config.clientSecretSealed ? this.box.open(config.clientSecretSealed) : "";
    if (clientSecret) form.set("client_secret", clientSecret);

    const tokenResponse = await this.#fetchJson(doc.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form.toString(),
    });
    if (!tokenResponse.id_token) {
      throw fail("OIDC provider did not return an ID token.", 502, "missing-id-token");
    }

    const claims = await this.#verifyIdToken(tokenResponse.id_token, {
      expectedIssuer: config.issuer,
      expectedClientId: config.clientId,
      expectedNonce: pending.nonce,
      jwksUri: doc.jwks_uri,
    });

    let email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
    let emailVerified = claims.email_verified;
    const claimed = (value) => (value === undefined || value === null ? null : value === true || value === "true");
    let displayName = String(claims.name || claims.preferred_username || "").trim();

    if (!email && tokenResponse.access_token && doc.userinfo_endpoint) {
      try {
        const userinfo = await this.#fetchJson(doc.userinfo_endpoint, {
          headers: { Authorization: `Bearer ${tokenResponse.access_token}`, Accept: "application/json" },
        });
        if (userinfo.sub && userinfo.sub === claims.sub) {
          if (typeof userinfo.email === "string") email = userinfo.email.trim().toLowerCase();
          if (userinfo.email_verified !== undefined) emailVerified = userinfo.email_verified;
          if (!displayName) displayName = String(userinfo.name || userinfo.preferred_username || "").trim();
        }
      } catch { /* userinfo is best effort */ }
    }

    // true, false, or null when the provider does not say: an address known to be unverified identifies nobody.
    const verified = claimed(emailVerified);
    if (verified === false) email = "";

    const linkKey = `${config.issuer}|${claims.sub}`;
    const existingLink = this.linksStore.get(linkKey);
    let profileId = existingLink?.profileId && this.profiles.get(existingLink.profileId) ? existingLink.profileId : null;

    let invited = false;
    if (pending.invitation) {
      const entry = this.#invitation(pending.invitation);
      if (!entry) throw fail("Invalid or expired invitation.", 403, "invitation-expired");
      if (profileId && profileId !== entry.profileId) throw fail("This SSO identity is already linked to another account.", 409, "already-linked");
      await this.invitations.consume(pending.invitation);
      profileId = entry.profileId;
      invited = true;
    }

    if (!profileId && email) {
      const matched = Object.entries(this.profiles.store.all()).find(([, profile]) => profile.email && profile.email.toLowerCase() === email);
      if (matched && verified !== true) {
        await this.#requestLink(linkKey, { profileId: matched[0], issuer: config.issuer, sub: claims.sub, email, name: displayName.slice(0, 80) });
        throw fail("Your SSO provider does not confirm your email address. Open your invitation link, or ask an administrator to link your SSO identity to your account.", 403, "link-needed");
      }
      if (matched) profileId = matched[0];
    }

    if (!profileId) {
      if (config.provisioning === "existing") {
        throw fail("No Noyau account matches this SSO identity. Ask an administrator for access.", 403, "no-account");
      }
      if (config.allowedDomains.length) {
        const domain = email.includes("@") ? email.split("@")[1] : "";
        if (!domain || !config.allowedDomains.includes(domain)) {
          throw fail("Your email domain is not allowed to create an account via SSO.", 403, "domain-denied");
        }
      }
      const fallbackName = displayName || (email ? email.split("@")[0] : "Member");
      const created = await this.profiles.create({
        name: fallbackName,
        email: email || null,
        role: "user",
        pending: config.provisioning === "pending",
        grants: false,
        password: null,
      });
      profileId = created.id;
      if (typeof this.onCreated === "function") await this.onCreated(created);
    }

    await this.linksStore.set(linkKey, {
      profileId,
      issuer: config.issuer,
      sub: claims.sub,
      email: email || null,
      linkedAt: existingLink?.linkedAt || new Date(this.now()).toISOString(),
      lastUsedAt: new Date(this.now()).toISOString(),
    });
    if (this.requestsStore.get(linkKey)) await this.requestsStore.remove(linkKey);

    const profile = this.profiles.get(profileId);
    if (!profile) throw fail("Account not found.", 404, "no-account");
    if (profile.disabled) throw fail("Account disabled. Contact an administrator.", 403, "profile-disabled");
    if (profile.pending) throw fail("Your account is awaiting an administrator's approval.", 403, "profile-pending");
    return { profileId, profile: this.profiles.getPublic(profileId), sub: claims.sub, email: email || null, invited };
  }

  async removeProfileLinks(profileId) {
    for (const [key, link] of Object.entries(this.linksStore.all())) {
      if (link?.profileId === profileId) await this.linksStore.remove(key);
    }
    for (const [key, request] of Object.entries(this.requestsStore.all())) {
      if (request?.profileId === profileId) await this.requestsStore.remove(key);
    }
  }

  async #requestLink(key, request) {
    const now = this.now();
    const others = Object.entries(this.requestsStore.all()).filter(([other]) => other !== key).sort(([, a], [, b]) => a.requestedAt - b.requestedAt);
    const excess = others.length - (LINK_REQUESTS_MAX - 1);
    for (const [index, [other, entry]] of others.entries()) if (index < excess || entry.requestedAt + LINK_REQUEST_TTL_MS <= now) await this.requestsStore.remove(other);
    await this.requestsStore.set(key, { id: base64url(crypto.createHash("sha256").update(key).digest()).slice(0, 22), ...request, requestedAt: now });
  }

  #openRequests() {
    const { issuer } = this.#rawConfig();
    return Object.entries(this.requestsStore.all()).filter(([, entry]) => entry.issuer === issuer && entry.requestedAt + LINK_REQUEST_TTL_MS > this.now() && this.profiles.get(entry.profileId));
  }

  /** Sign-ins whose address matches an account but is not confirmed by the provider: an administrator decides. */
  linkRequests() {
    return this.#openRequests().sort(([, a], [, b]) => b.requestedAt - a.requestedAt).map(([, { id, profileId, sub, email, name, requestedAt }]) => ({
      id, sub, email, name, requestedAt, profile: { id: profileId, name: this.profiles.get(profileId).name },
    }));
  }

  // Whoever holds the primary account owns this machine: only they link an identity to it.
  async resolveLinkRequest(id, { accept, actorId }) {
    const found = this.#openRequests().find(([, entry]) => entry.id === id);
    if (!found) throw fail("This request has expired.", 404, "request-expired");
    const [key, request] = found;
    if (accept) {
      if (this.profiles.get(request.profileId).primary && request.profileId !== actorId) throw fail("Only the primary account can change its own sign-in.", 403, "primary-account");
      const { profileId, issuer, sub, email } = request;
      await this.linksStore.set(key, { profileId, issuer, sub, email, linkedAt: new Date(this.now()).toISOString(), linkedBy: actorId });
    }
    await this.requestsStore.remove(key);
    return request;
  }
}

// Ties the callback to the browser that started the sign-in. Lax: the provider's redirect is a cross-site navigation.
const STATE_COOKIE = "noyau_oidc";
const stateDigest = (state) => crypto.createHash("sha256").update(String(state)).digest("base64url");
const stateCookie = (value, maxAge, secure) => `${STATE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/api/auth/oidc; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;

const sessionCookie = (token, secure) => `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;

export function oidcPublicRoutes({ service, secret, throttle, audit = null, openSession = null, waitFor = () => null, secureCookie = () => true, originOf = requestOrigin }) {
  const router = express.Router();
  const remoteKey = (request) => `oidc:${request.ip || request.socket.remoteAddress || "unknown"}`;

  router.get("/status", (_request, response) => {
    response.set("Cache-Control", "no-store").json(service.publicStatus());
  });

  router.get("/start", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const retry = throttle?.retryAfter?.(remoteKey(request)) || 0;
    if (retry) return response.redirect(302, `/?oidc_error=${encodeURIComponent("Too many attempts. Try again later.")}`);
    try {
      const { authorizeUrl, state } = await service.beginLogin({ origin: originOf(request), invitation: typeof request.query.invitation === "string" ? request.query.invitation : null });
      response.set("Set-Cookie", stateCookie(stateDigest(state), STATE_TTL_MS / 1000, secureCookie(request)));
      response.redirect(302, authorizeUrl);
    } catch (error) {
      if (error.code === "invitation-expired") throttle?.fail?.(remoteKey(request));
      response.redirect(302, `/?oidc_error=${encodeURIComponent(error.message || "SSO sign-in failed.")}`);
    }
  });

  router.get("/callback", async (request, response) => {
    response.set("Cache-Control", "no-store");
    const clearState = stateCookie("", 0, secureCookie(request));
    response.set("Set-Cookie", clearState);
    try {
      const started = parseCookies(request.headers.cookie)[STATE_COOKIE];
      if (typeof request.query.state !== "string" || started !== stateDigest(request.query.state)) throw fail("Sign-in session expired. Try again.", 401, "state-expired");
      const result = await service.completeLogin({
        code: typeof request.query.code === "string" ? request.query.code : "",
        state: typeof request.query.state === "string" ? request.query.state : "",
        error: typeof request.query.error === "string" ? request.query.error : "",
        errorDescription: typeof request.query.error_description === "string" ? request.query.error_description : "",
      });
      throttle?.clear?.(remoteKey(request));
      if (result.invited) await audit?.record({ actorId: result.profileId, action: "user.invite-accept", targetId: result.profileId });
      // The fragment never reaches a server or a log; the page reads it once and shows the code.
      const waiting = result.invited ? null : waitFor(request, result.profileId);
      if (waiting) return response.redirect(302, `/#device-approval=${encodeURIComponent(JSON.stringify(waiting))}`);
      const session = openSession ? await openSession(request, response, result.profileId, result.invited ? "invite" : "oidc") : null;
      const token = createSessionToken({
        profileId: result.profileId,
        ...(session ? { issuedAt: session.createdAt, sessionId: session.id } : {}),
      }, secret);
      response.append("Set-Cookie", sessionCookie(token, secureCookie(request)));
      response.redirect(302, "/");
    } catch (error) {
      if (error.statusCode === 401) throttle?.fail?.(remoteKey(request));
      response.redirect(302, `/?oidc_error=${encodeURIComponent(error.message || "SSO sign-in failed.")}`);
    }
  });

  return router;
}

export function oidcAdminRoutes({ service, audit = null, originOf = requestOrigin }) {
  const router = express.Router();

  router.get("/", (request, response) => {
    response.set("Cache-Control", "no-store").json(service.adminConfig(originOf(request)));
  });

  router.put("/", async (request, response, next) => {
    try {
      await service.saveConfig(request.body || {});
      const config = service.adminConfig(originOf(request));
      if (audit) {
        await audit.record({
          actorId: request.profile?.id || null,
          action: "oidc.update",
          targetId: "oidc",
          details: { enabled: config.enabled, providerName: config.providerName, issuer: config.issuer, provisioning: config.provisioning },
        });
      }
      response.set("Cache-Control", "no-store").json(config);
    } catch (error) {
      next(error);
    }
  });

  router.get("/link-requests", (_request, response) => {
    response.set("Cache-Control", "no-store").json({ requests: service.linkRequests() });
  });

  for (const [verb, accept] of [["link", true], ["dismiss", false]]) {
    router.post(`/link-requests/:id/${verb}`, async (request, response, next) => {
      try {
        const actorId = request.profile?.id || null;
        const { profileId, sub, email } = await service.resolveLinkRequest(request.params.id, { accept, actorId });
        await audit?.record({ actorId, action: `oidc.${verb}`, targetId: profileId, details: { sub, email } });
        response.set("Cache-Control", "no-store").json({ requests: service.linkRequests() });
      } catch (error) {
        next(error);
      }
    });
  }

  router.post("/test", async (request, response, next) => {
    try {
      const issuer = typeof request.body?.issuer === "string" && request.body.issuer.trim() ? request.body.issuer.trim() : null;
      const result = await service.testConnection(issuer);
      response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
