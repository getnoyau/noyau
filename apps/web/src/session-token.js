// SPDX-License-Identifier: AGPL-3.0-only
// Web browsers authenticate with the HttpOnly session cookie only: a token in localStorage would be readable by any XSS.
// The native app (Capacitor) still keeps one, because its requests go to a remote server through the native HTTP stack.
const KEYS = ["noyau:token", "token"];

export function nativeShell() {
  try { return globalThis.Capacitor?.isNativePlatform?.() === true; } catch { return false; }
}

export function sessionToken(storage = globalThis.localStorage, native = nativeShell()) {
  if (!native) return null;
  try { return storage?.getItem(KEYS[0]) || storage?.getItem(KEYS[1]) || null; } catch { return null; }
}

export function rememberSessionToken(token, storage = globalThis.localStorage, native = nativeShell()) {
  if (!native || typeof token !== "string" || !token) return;
  try { for (const key of KEYS) storage?.setItem(key, token); } catch { /* optional storage */ }
}

// Migration: a token left by an older web build is deleted on load.
export function forgetWebSessionToken(storage = globalThis.localStorage, native = nativeShell()) {
  if (native) return;
  try { for (const key of KEYS) storage?.removeItem(key); } catch { /* optional storage */ }
}

// Native sign-out: the bearer token and the cookies kept for this server's Noyau Connect channel go, or the next launch signs back in.
export function forgetNativeCredentials(origin, storage = globalThis.localStorage) {
  try {
    for (const key of KEYS) storage?.removeItem(key);
    const jar = JSON.parse(storage?.getItem("noyau:home-cookies") || "{}");
    const target = new URL(String(origin)).origin;
    if (jar && typeof jar === "object" && target in jar) { delete jar[target]; storage?.setItem("noyau:home-cookies", JSON.stringify(jar)); }
  } catch { /* optional storage or invalid origin */ }
}

export function sessionAuthHeaders(storage, native) {
  const token = sessionToken(storage, native);
  return token ? { authorization: `Bearer ${token}` } : {};
}
