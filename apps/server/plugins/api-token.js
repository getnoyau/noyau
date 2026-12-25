// SPDX-License-Identifier: AGPL-3.0-only
// Short-lived token for ctx.noyau loopback calls: signed claims {pluginId, profileId, method, path, exp}.
// Never the master token, never a delegated X-Noyau-Profile header, and only the routes ctx.noyau needs.
import crypto from "node:crypto";

const PLUGIN_TOKEN_PREFIX = "npt_";
const DEFAULT_TTL_MS = 60_000;

// Exhaustive allowlist (method + path, query ignored); everything else, admin and token routes included, is refused.
const PLUGIN_API_ROUTES = [
  ["GET", /^\/api\/notes$/],
  ["POST", /^\/api\/notes$/],
  ["GET", /^\/api\/todos$/],
  ["GET", /^\/api\/projects$/],
  ["GET", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/(?:links|brand|brand-file|design-bible|design-bible-image|media-files|media-file-thumbnail|plugin-data\/[a-z0-9-]+|comments|comments\/log)$/],
  ["PUT", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/comments\/networks\/[a-z]{1,20}$/],
  ["POST", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/comments\/networks\/[a-z]{1,20}\/resume$/],
  ["POST", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/comments\/pause$/],
  ["PATCH", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/comments\/cards\/[a-z]{2}_[a-f0-9]{12}$/],
  ["POST", /^\/api\/projects\/project-[a-z0-9]+-[a-f0-9]{6}\/comments\/cards\/[a-z]{2}_[a-f0-9]{12}\/(?:open|send|outcome|skip)$/],
  ["GET", /^\/api\/sessions$/],
];

const pathOf = (url) => String(url || "").split("?")[0];

// True when method + path match one entry of `routes`; dot segments and encoded separators never do.
export function loopbackRouteAllowed(routes, method, url) {
  const pathname = pathOf(url);
  if (pathname.includes("..") || pathname.includes("//") || /%2e|%2f|%5c/i.test(pathname)) return false;
  return routes.some(([allowedMethod, pattern]) => allowedMethod === String(method).toUpperCase() && pattern.test(pathname));
}

export const pluginRouteAllowed = (method, url) => loopbackRouteAllowed(PLUGIN_API_ROUTES, method, url);

export const isPluginApiToken = (token) => typeof token === "string" && token.startsWith(PLUGIN_TOKEN_PREFIX);

// `prefix` and `routeAllowed` let another in-process caller (the Telegram channel) get its own token kind and allowlist.
export function createPluginApiTokens({ key = crypto.randomBytes(32), clock = () => Date.now(), ttlMs = DEFAULT_TTL_MS, prefix = PLUGIN_TOKEN_PREFIX, routeAllowed = pluginRouteAllowed } = {}) {
  const sign = (body) => crypto.createHmac("sha256", key).update(body).digest("base64url");

  function issue({ pluginId, profileId, method, path: apiPath }) {
    if (!pluginId || !profileId) throw new Error("Plugin token needs a plugin and a profile.");
    if (!routeAllowed(method, apiPath)) throw Object.assign(new Error("Route not allowed for plugins."), { statusCode: 403 });
    const body = Buffer.from(JSON.stringify({ p: String(pluginId), u: String(profileId), m: String(method).toUpperCase(), r: pathOf(apiPath), e: clock() + ttlMs })).toString("base64url");
    return `${prefix}${body}.${sign(body)}`;
  }

  // Returns {pluginId, profileId} only when signature, expiry, allowlist and the bound method+path all match.
  function verify(token, { method, url }) {
    if (typeof token !== "string" || !token.startsWith(prefix)) return null;
    const [body, mac, extra] = token.slice(prefix.length).split(".");
    if (!body || !mac || extra !== undefined) return null;
    const expected = sign(body);
    if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
    let claims;
    try { claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
    if (!claims || typeof claims.p !== "string" || typeof claims.u !== "string" || !(claims.e > clock())) return null;
    if (!routeAllowed(method, url) || claims.m !== String(method).toUpperCase() || claims.r !== pathOf(url)) return null;
    return { pluginId: claims.p, profileId: claims.u };
  }

  return { issue, verify };
}

// Auth-path helper: the profile comes from the signed claims only; X-Noyau-Profile and ?profile= are never read.
export function authenticatePluginRequest(request, tokens, { allowed = () => true, isToken = isPluginApiToken } = {}) {
  const header = request.headers?.authorization || "";
  const bearer = header.replace(/^Bearer\s+/i, "");
  if (!isToken(bearer)) return null;
  const claims = tokens.verify(bearer, { method: request.method, url: request.originalUrl || request.url });
  if (!claims || !allowed(claims)) return { denied: true };
  return { pluginId: claims.pluginId, profileId: claims.profileId };
}

// Headers for the loopback call: the restricted token, no master token, no delegated profile.
export function pluginLoopbackHeaders(tokens, { pluginId, profileId, pluginName, method, path: apiPath }) {
  const label = `Plugin · ${pluginName || pluginId}`;
  return { "content-type": "application/json", authorization: `Bearer ${tokens.issue({ pluginId, profileId, method, path: apiPath })}`, "x-noyau-caller": label, "x-noyau-caller-name": label };
}
