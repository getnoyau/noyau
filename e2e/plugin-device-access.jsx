// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { PluginDeviceAccess } from "../apps/web/src/plugins/device-access.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/auth-screens.css";
import "../apps/web/src/design/touch.css";

// Simulated server: one plugin with device access, one without; the token comes back once from POST.
const params = new URLSearchParams(window.location.search);
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";
const later = new Date(Date.now() + 90 * 86400000).toISOString();
let devices = params.get("empty") ? [] : [{ id: "dev-1", label: "Tablette du salon", createdAt: new Date().toISOString(), expiresAt: later }];
window.apiCalls = [];
async function api(url, options = {}) {
  const method = options.method || "GET";
  window.apiCalls.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
  if (url === "/api/plugins/contributions") return { plugins: [{ id: "pantry", name: "Garde-manger", devices: true }, { id: "notes", name: "Notes" }] };
  if (url === "/api/plugins/pantry/devices" && method === "GET") return { devices };
  if (url === "/api/plugins/pantry/devices" && method === "POST") {
    const device = { id: `dev-${devices.length + 2}`, label: JSON.parse(options.body).label || "Appareil", createdAt: new Date().toISOString(), expiresAt: later };
    devices = [...devices, device];
    return { device, token: "npd_once-only-token-0123456789" };
  }
  const revoke = url.match(/^\/api\/plugins\/pantry\/devices\/(.+)$/);
  if (revoke && method === "DELETE") { devices = devices.filter((device) => device.id !== decodeURIComponent(revoke[1])); return { ok: true }; }
  throw new Error("Route inconnue.");
}

createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 24, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}>
  <div className="ny-settings-body"><div className="panel settings-list"><PluginDeviceAccess api={api} /></div></div>
</div>);
