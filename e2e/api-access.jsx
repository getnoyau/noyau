// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import ApiAccessSettings from "../apps/web/src/api-access-settings.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";

let tokens = [{ id: "old", name: "Ancien script", scope: "read", createdAt: Date.parse("2026-01-02"), expiresAt: Date.parse("2026-02-01"), expired: true, lastUsedAt: null }];
window.apiCalls = [];
async function api(url, options = {}) {
  window.apiCalls.push({ url, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
  if (options.method === "POST") {
    const body = JSON.parse(options.body);
    const token = { id: "abcd1234abcd1234", name: body.name, scope: body.scope, createdAt: Date.now(), expiresAt: body.days ? Date.now() + body.days * 86_400_000 : null, expired: false, lastUsedAt: null };
    tokens = [token, ...tokens];
    return { ...token, token: "nyk_abcd1234abcd1234_" + "x".repeat(43) };
  }
  if (options.method === "DELETE") { tokens = tokens.filter((token) => !url.endsWith(token.id)); return {}; }
  return { tokens };
}
createRoot(document.getElementById("root")).render(<ApiAccessSettings api={api}/>);
