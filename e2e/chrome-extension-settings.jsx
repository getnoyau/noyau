// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ChromeExtensionSettings from "../apps/web/src/chrome-extension-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

const theme = new URLSearchParams(location.search).get("theme");
if (theme) document.documentElement.dataset.theme = theme;
let tokens = [{ id: "a1b2c3d4e5f60718", name: "Chrome · Work laptop with a rather long profile name", scope: "extension", createdAt: Date.parse("2026-11-02"), expiresAt: Date.parse("2027-11-02"), expired: false, lastUsedAt: Date.parse("2026-12-06") }];
// ?requests=1: a browser asked for access from the extension.
let requests = new URLSearchParams(location.search).get("requests") ? [{ id: "req1", code: "K7Q-2MX", name: "Chrome on Linux", createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000 }] : [];
window.apiCalls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  window.apiCalls.push({ url, method });
  if (url === "/api/extension/pairing-codes" && method === "POST") return { code: "K7Q2M-XH9PA", expiresAt: Date.now() + 10 * 60_000 };
  if (url === "/api/extension/pairing-codes") return {};
  if (url === "/api/extension/pair-requests") return { requests };
  if (url.startsWith("/api/extension/pair-requests/")) {
    if (method === "POST") tokens = [...tokens, { id: "f0e1d2c3b4a59687", name: "Chrome · Chrome on Linux", scope: "extension", createdAt: Date.now(), expiresAt: Date.now() + 365 * 86_400_000, expired: false, lastUsedAt: null }];
    requests = [];
    return null;
  }
  if (method === "DELETE") { tokens = tokens.filter((token) => !url.endsWith(token.id)); return {}; }
  return { tokens };
}
createRoot(document.getElementById("root")).render(<ChromeExtensionSettings api={api}/>);
