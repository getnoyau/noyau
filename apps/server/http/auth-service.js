// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { agentTokenSession, isAgentToken } from "../agent-tokens.js";
import { apiTokenAllows } from "../api-tokens.js";
import { verifyBuildGrant, verifyProjectFileGrant } from "../build-grant.js";
import { parseCookies } from "../cookies.js";
import { REMEMBER_SESSION_MS } from "../login-sessions.js";
import { authenticatePluginRequest, isPluginApiToken } from "../plugins/api-token.js";
import { isTelegramApiToken } from "../telegram/telegram-loopback.js";
import { SESSION_MAX_AGE_MS, createLoginThrottle, createSessionToken, verifySessionToken } from "../security.js";
import { withoutWebToken } from "../session-exposure.js";

const SIGNED_TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/;
const FILE_GRANT_ROUTE = /^\/api\/projects\/[^/]+\/files\/[^/]+$/;
const VALID_HOST_PATTERN = /^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/;
const MASTER_KEY_THROTTLE_LIMIT = 20;
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1"]);
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

// Behind a trusted proxy, request.ip is the client IP (X-Forwarded-For); otherwise everyone would share one throttle bucket.
export function requestAddress(request) {
  return String(request.ip || request.socket.remoteAddress || "unknown");
}

export function throttled(response, ...waits) {
  const retryAfter = Math.max(0, ...waits);
  if (!retryAfter) return false;
  response.setHeader("Retry-After", String(retryAfter));
  response.status(429).json({ error: "Too many attempts. Try again later.", retryAfter });
  return true;
}

export function httpsOrigin(request) {
  if (!request.secure) {
    const error = new Error("HTTPS required to install or download a build on a remote device.");
    error.statusCode = 400;
    throw error;
  }
  const host = String(request.headers.host || "");
  if (!VALID_HOST_PATTERN.test(host)) {
    const error = new Error("Invalid HTTPS host.");
    error.statusCode = 400;
    throw error;
  }
  return `https://${host}`;
}

export function loopbackRequest(request) {
  const address = String(request.socket.remoteAddress || "").replace(/^::ffff:/, "");
  const hostname = String(request.hostname || "").replace(/^\[|\]$/g, "");
  // A request relayed by a local proxy arrives from 127.0.0.1 without originating from this host.
  return LOOPBACK_ADDRESSES.has(address) && LOOPBACK_HOSTS.has(hostname) && !request.headers["x-forwarded-for"];
}

// HTTP request authentication, login session issuance, global sign-out, and signed build-grant resolution.
export function createHttpAuthService({
  accessToken,
  apiTokens,
  biometricAuth,
  buildGrantSecret,
  cancelPairings = () => {},
  forgetDevices = async () => {},
  fromInternet = () => false,
  allowsRemoteKey = () => false,
  onRemoteKey = () => {},
  enter,
  getSocketServers,
  loginSessions,
  moduleOwned,
  moduleService,
  passkeyAuth,
  getPluginApiTokens,
  getTelegramApiTokens = () => null,
  telegramAllowed = () => false,
  plugins,
  primaryProfileId,
  profileActivity,
  profileService,
  signingSecret,
  store,
}) {
  const masterKeyThrottle = createLoginThrottle({ limit: MASTER_KEY_THROTTLE_LIMIT });

  function tokenMatches(candidate = "") {
    const expected = crypto.createHash("sha256").update(accessToken).digest();
    const actual = crypto.createHash("sha256").update(String(candidate)).digest();
    return crypto.timingSafeEqual(expected, actual);
  }

  // Login token: signed, not predating a forced sign-out, and still registered if tied to a login session.
  // Legacy / passkey / biometric tokens without a session id keep the shorter default lifetime.
  // The access key opens everything without a session and also signs sessions and agent tokens. From the Internet, neither the
  // key nor anything its holder could sign alone is accepted: only what this server registered. The one check for every
  // route, download, ticket and WebSocket, since all of them go through authenticated().
  const refusesKeyMade = (request) => !allowsRemoteKey() && fromInternet(request);

  function verifyLoginToken(token, { touch = true } = {}) {
    const verified = verifySessionToken(token, signingSecret, REMEMBER_SESSION_MS);
    if (!verified || !profileService.tokenValid(verified.profileId, verified.issuedAt)) return null;
    if (verified.sessionId) return loginSessions.check(verified.sessionId, verified.profileId, { touch }) ? verified : null;
    return Date.now() - verified.issuedAt <= SESSION_MAX_AGE_MS ? verified : null;
  }

  function loginTokenActive(verified) {
    return Boolean(
      verified
      && profileService.get(verified.profileId)
      && (!verified.biometricDeviceId || biometricAuth.active(verified.biometricDeviceId, verified.profileId))
      && (!verified.passkeyId || passkeyAuth.active(verified.passkeyId, verified.profileId)),
    );
  }

  // For a connection already open: the login that opened it was not revoked and has not expired, and its account is active.
  // An API token is checked the same way; an agent's own stream ends with the agent.
  function connectionAllowed(request) {
    const profileId = request.profileId || request.profile?.id || request.sessionProfileId;
    if (profileId && !profileService.isActive(profileId)) return false;
    if (request.apiTokenId) return apiTokens.active(request.apiTokenId);
    if (request.masterAuthenticated || !request.rawSessionToken) return true;
    return Boolean(loginTokenActive(verifyLoginToken(request.rawSessionToken, { touch: false })));
  }

  // Opens a registered login session (visible and revocable) and sets the HttpOnly cookie.
  async function issueSession(request, response, profile, { remember = false, method = "password", ...device } = {}) {
    response.removeHeader("Set-Cookie");
    const session = await enter(request, response, profile.id, { remember, method, ...device });
    const token = createSessionToken({ profileId: profile.id, issuedAt: session.createdAt, sessionId: session.id }, signingSecret);
    const maxAge = remember ? `Max-Age=${Math.floor((session.expiresAt - session.createdAt) / 1000)}; ` : "";
    response.append("Set-Cookie", `noyau_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; ${maxAge}Secure`);
    profileActivity.touch(profile.id, "login");
    return withoutWebToken(request, { ok: true, profile, token, expiresAt: session.expiresAt });
  }

  // Forced sign-out: revokes registered sessions, previously issued tokens, and open real-time sockets.
  // Long-lived API tokens and paired extensions go too: whoever made one with a stolen session loses it here.
  async function signOutEverywhere(profileId, { except = null } = {}) {
    cancelPairings(profileId);
    await forgetDevices(profileId, { exceptSession: except });
    await apiTokens.revokeProfile(profileId);
    const count = await loginSessions.revokeProfile(profileId, { except });
    if (!except) {
      await profileService.revokeTokens(profileId);
      for (const server of getSocketServers()) {
        for (const client of server.clients) {
          if (client.noyauProfileId === profileId) client.close(4401, "signed-out");
        }
      }
    }
    return count;
  }

  function authenticated(request) {
    // Authorization header only: a credential in the URL leaks through history, Referer, and proxy logs.
    const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, "") || "";
    if (bearer) {
      if (isPluginApiToken(bearer)) {
        const plugin = authenticatePluginRequest(request, getPluginApiTokens(), {
          allowed: ({ pluginId, profileId }) => (
            Boolean(profileService.get(profileId))
            && plugins.thirdParty.has(pluginId)
            && plugins.availableTo(pluginId, { admin: profileService.isAdmin(profileId) })
          ),
        });
        if (!plugin || plugin.denied) {
          request.apiTokenDenied = true;
          return false;
        }
        request.sessionProfileId = plugin.profileId;
        request.pluginApiId = plugin.pluginId;
        return true;
      }

      // The Telegram bridge: its own token kind and route allowlist, for a profile whose bot is connected.
      if (isTelegramApiToken(bearer)) {
        const tokens = getTelegramApiTokens();
        const channel = tokens && authenticatePluginRequest(request, tokens, {
          isToken: isTelegramApiToken,
          allowed: ({ profileId }) => Boolean(profileService.get(profileId)) && profileService.can(profileId, "agents") && telegramAllowed(profileId),
        });
        if (!channel || channel.denied) {
          request.apiTokenDenied = true;
          return false;
        }
        request.sessionProfileId = channel.profileId;
        request.channelApiId = "telegram";
        return true;
      }

      // Agent token: acts as the agent's owner only; X-Noyau-Profile is ignored.
      if (isAgentToken(bearer)) {
        if (!request.headers.authorization) return false;
        if (refusesKeyMade(request)) { request.remoteKeyRefused = true; return false; }
        const sessionId = agentTokenSession(signingSecret, bearer);
        const entry = sessionId ? store.get(sessionId) : null;
        const owner = entry && !entry.archived ? entry.profileId || null : null;
        if (!owner || !profileService.can(owner, "agents")) return false;
        request.sessionProfileId = owner;
        request.agentSessionId = sessionId;
        return true;
      }

      // Anything not shaped like a signed or prefixed token is treated as a master key guess and throttled per address.
      const keyGuess = !bearer.startsWith("nyk_") && !SIGNED_TOKEN_SHAPE.test(bearer);
      if (keyGuess && refusesKeyMade(request)) {
        // The same answer for a right and a wrong key, and no count: behind a proxy it would lock out this computer's own hooks.
        if (tokenMatches(bearer)) onRemoteKey(request);
        request.remoteKeyRefused = true;
        return false;
      }
      if (keyGuess && masterKeyThrottle.retryAfter(requestAddress(request))) return false;
      if (tokenMatches(bearer)) {
        request.sessionProfileId = primaryProfileId;
        request.masterAuthenticated = true;
        request.rawSessionToken = bearer;
        return true;
      }

      // Per-client API tokens: allowed only on allowlisted routes for their scope.
      const apiToken = apiTokens.authenticate(bearer);
      if (apiToken) {
        if (!apiTokenAllows({ method: request.method, url: request.originalUrl || request.url, scope: apiToken.scope })) {
          request.apiTokenDenied = true;
          return false;
        }
        request.sessionProfileId = apiToken.profileId;
        request.apiTokenId = apiToken.tokenId;
        request.apiTokenName = apiToken.name;
        request.apiTokenScope = apiToken.scope;
        return true;
      }

      const verified = verifyLoginToken(bearer);
      if (verified && !verified.sessionId && refusesKeyMade(request)) { request.remoteKeyRefused = true; return false; }
      if (loginTokenActive(verified)) {
        request.sessionProfileId = verified.profileId;
        request.rawSessionToken = bearer;
        request.loginSessionId = verified.sessionId || null;
        return true;
      }
      if (keyGuess) masterKeyThrottle.fail(requestAddress(request));
    }

    // A file grant opens one file for reading, nothing else, and never for a deleted account.
    if (
      request.query?.grant
      && (request.method === "GET" || request.method === "HEAD")
      && FILE_GRANT_ROUTE.test(String(request.originalUrl || "").split("?")[0])
    ) {
      const verified = verifyProjectFileGrant(buildGrantSecret, request.query.grant);
      if (verified && profileService.get(verified.profileId)) {
        request.sessionProfileId = verified.profileId;
        request.fileGrant = verified;
        return true;
      }
    }

    const cookie = parseCookies(request.headers.cookie).noyau_session;
    if (cookie) {
      const verified = verifyLoginToken(cookie);
      if (loginTokenActive(verified) && (verified.sessionId || !refusesKeyMade(request))) {
        request.sessionProfileId = verified.profileId;
        request.rawSessionToken = cookie;
        request.loginSessionId = verified.sessionId || null;
        request.cookieAuthenticated = true;
        return true;
      }
    }
    return false;
  }

  async function grantedBuild(request) {
    const grant = verifyBuildGrant(buildGrantSecret, request.params.grant);
    if (!grant || !moduleOwned(grant.profileId, grant.moduleId)) return null;
    const artifact = await moduleService.buildFile(grant.moduleId, grant.buildId).catch(() => null);
    if (!artifact) return null;
    return { grant, artifact, module: moduleService.get(grant.moduleId) };
  }

  function isAdminRequest(request) {
    return profileService.isAdmin(request.profile?.id);
  }

  return {
    authenticated,
    connectionAllowed,
    grantedBuild,
    isAdminRequest,
    issueSession,
    signOutEverywhere,
    tokenMatches,
    verifyLoginToken,
  };
}
