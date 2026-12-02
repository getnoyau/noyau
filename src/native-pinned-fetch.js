// SPDX-License-Identifier: AGPL-3.0-only
// Capacitor WebView cannot use the scoped iOS trust handler for cross-origin
// LAN/self-signed HTTPS requests. Send all first-party requests (except FormData)
// through CapacitorHttp so GET, POST, PATCH, PUT, DELETE share TLS trust and cookies.
export async function pinnedRead(input, options = {}, { request, origin, originalFetch }) {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, globalThis.location?.href || origin);
  const method = String(options.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
  const rawBody = options.body;
  // CapacitorHttp only serialises strings/JSON: binary uploads keep the WebView fetch.
  const isForm = (typeof FormData !== "undefined" && rawBody instanceof FormData) || (typeof Blob !== "undefined" && rawBody instanceof Blob) || rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody);
  if (url.origin !== origin || isForm) return originalFetch(input, options);
  const headers = Object.fromEntries(new Headers(options.headers || (input instanceof Request ? input.headers : undefined)).entries());
  const token = typeof localStorage !== "undefined" ? (localStorage.getItem("noyau:token") || localStorage.getItem("token")) : null;
  if (token && !headers.authorization && !headers.Authorization) {
    headers.authorization = `Bearer ${token}`;
  }
  const signal = options.signal || (input instanceof Request ? input.signal : undefined);
  if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
  let abort;
  const cancelled = new Promise((_, reject) => { if (signal) { abort = () => reject(signal.reason || new DOMException("Aborted", "AbortError")); signal.addEventListener("abort", abort, { once: true }); } });
  let data;
  if (!["GET", "HEAD"].includes(method) && rawBody !== undefined && rawBody !== null) {
    if (typeof rawBody === "string") {
      const ct = headers["content-type"] || headers["Content-Type"] || "";
      if (ct.toLowerCase().includes("application/json")) {
        try { data = JSON.parse(rawBody); } catch { data = rawBody; }
      } else {
        data = rawBody;
      }
    } else {
      data = rawBody;
    }
  }
  try {
    const result = await Promise.race([request({ url: url.href, method, headers, ...(data !== undefined ? { data } : {}), responseType: "arraybuffer", connectTimeout: 12000, readTimeout: ["GET", "HEAD"].includes(method) ? 12000 : 120000 }), cancelled]);
    let body = null;
    if (method !== "HEAD" && ![204, 205, 304].includes(result.status)) {
      const contentType = Object.entries(result.headers || {}).find(([key]) => key.toLowerCase() === "content-type")?.[1] || "";
      if (contentType.toLowerCase().includes("application/json")) {
        body = typeof result.data === "string" ? result.data : JSON.stringify(result.data);
      } else {
        const raw = typeof result.data === "string" ? result.data.replace(/[\r\n\s]/g, "") : "";
        try {
          const binary = atob(raw);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          body = bytes;
        } catch {
          body = typeof result.data === "string" ? result.data : JSON.stringify(result.data ?? "");
        }
      }
    }
    const safeHeaders = { ...(result.headers || {}) };
    delete safeHeaders["content-encoding"];
    delete safeHeaders["Content-Encoding"];
    delete safeHeaders["content-length"];
    delete safeHeaders["Content-Length"];
    return new Response(body, { status: result.status, headers: safeHeaders });
  } finally { if (abort) signal.removeEventListener("abort", abort); }
}
