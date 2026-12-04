// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";

// The iOS app has no service worker: without these headers, every opening revalidates everything over the network.
export function staticCachePolicy(filePath) {
  const normalized = String(filePath).split(path.sep).join("/");
  if (/\/sw\.js$|\.html$/.test(normalized)) return null;
  if (normalized.includes("/assets/")) return "public, max-age=31536000, immutable";
  return "public, max-age=86400, stale-while-revalidate=604800";
}

export function staticCacheHeaders(response, filePath) {
  const policy = staticCachePolicy(filePath);
  if (policy && !response.getHeader("Cache-Control")) response.setHeader("Cache-Control", policy);
}
