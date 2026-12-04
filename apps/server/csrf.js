// SPDX-License-Identifier: AGPL-3.0-only
// CSRF guard for cookie-authenticated writes (see the session check in index.js).

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Exact origins of the mobile WebView (iOS capacitor://, Android androidScheme https). The desktop app loads the server itself.
export const NATIVE_APP_ORIGINS = new Set(["capacitor://localhost", "https://localhost"]);

const hostName = (host) => String(host || "").toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");

// The app's WebView is never same-site with the server it talks to; a page on another port of localhost is.
function nativeAppRequest(request, origin) {
  if (!NATIVE_APP_ORIGINS.has(origin)) return false;
  if (request.headers["sec-fetch-site"] === "same-site") return false;
  return hostName(request.headers.host) !== new URL(origin).hostname;
}

// Write coming from another origin: Sec-Fetch-Site (recent browsers), otherwise Origin.
export function crossSiteWrite(request) {
  const origin = request.headers.origin;
  if (origin && nativeAppRequest(request, origin)) return false;
  const site = request.headers["sec-fetch-site"];
  if (site) return site !== "same-origin" && site !== "none";
  if (!origin) return false;
  return origin !== `${request.protocol}://${request.headers.host}`;
}
