// SPDX-License-Identifier: AGPL-3.0-only
// Who may read the session token in a JSON body. A web page relies on the HttpOnly cookie alone, so an XSS cannot lift it;
// the native app (remote server, native HTTP stack) and non-browser clients (CLI, scripts, tests) still receive it.
import { NATIVE_APP_ORIGINS } from "./csrf.js";

const hostName = (host) => String(host || "").toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");

export function sessionTokenExposable(request) {
  const headers = request.headers || {};
  const origin = headers.origin;
  // The mobile WebView's own fetch (uploads) comes from capacitor://localhost or https://localhost to another host.
  if (origin && NATIVE_APP_ORIGINS.has(origin) && headers["sec-fetch-site"] !== "same-site" && headers["sec-fetch-site"] !== "same-origin" && hostName(headers.host) !== new URL(origin).hostname) return true;
  // Browsers attach Fetch Metadata (or at least Origin) to every page request and scripts cannot remove them.
  // Sec-Fetch-Mode alone is not a browser: Node's fetch (CLI, scripts) sends it without Site or Dest.
  if (headers["sec-fetch-site"] || headers["sec-fetch-dest"] || origin) return false;
  return true;
}

// Strips the token from a login/session body sent to a web page; the Set-Cookie header already carries the session.
export function withoutWebToken(request, body) {
  if (!body || sessionTokenExposable(request)) return body;
  const { token: _token, ...rest } = body;
  return rest;
}

// The plain-HTTP redirect must never echo a credential into the HTTPS URL (it would land in history and logs).
export function redirectTarget(originalUrl) {
  const raw = String(originalUrl || "/");
  const index = raw.indexOf("?");
  if (index < 0) return raw;
  const params = new URLSearchParams(raw.slice(index + 1));
  if (!["token", "access_token"].some((key) => params.has(key))) return raw;
  for (const key of ["token", "access_token"]) params.delete(key);
  const query = params.toString();
  return `${raw.slice(0, index)}${query ? `?${query}` : ""}`;
}
