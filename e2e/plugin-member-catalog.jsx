// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { PluginCatalog } from "../apps/web/src/plugins/member-catalog.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/admin-center.css";
import "../apps/web/src/design/touch.css";

// Simulated member view of /api/plugins/catalog. ?state=empty|fail|slow covers the other states.
const params = new URLSearchParams(window.location.search);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const entry = (id, name, description, extra) => ({ id, name, description, version: "2.0.0", icon: null, kind: "bundled", verified: true, source: { kind: "bundled" }, contributes: { views: 1 }, available: false, requested: false, ...extra });
let plugins = [
  entry("noyau-groceries", "Groceries", "Weekly menus, a household shopping list, imported recipes and dated store prices.", { contributes: { views: 1, schedules: 1, offline: 1 } }),
  entry("noyau-calendar", "Calendar", "Due tasks on a calendar, iCal subscriptions shared between accounts and .ics export.", { icon: svg, available: true, contributes: { views: 1, tools: 1 } }),
  entry("noyau-budget", "Budget", "Monthly spending, savings and linked bank accounts.", { kind: "community", source: { kind: "registry" }, requested: true, version: "2.0.1" }),
  entry("standup", "Standup", "Collects each agent's daily standup into one note.", { kind: "community", source: { kind: "git" }, verified: false, version: "0.3.0", available: true, contributes: { widgets: 1, tools: 2 } }),
];
window.apiCalls = [];
async function api(url, options = {}) {
  window.apiCalls.push({ url, method: options.method || "GET" });
  if (url === "/api/plugins/catalog") {
    if (params.get("state") === "slow") await new Promise((resolve) => setTimeout(resolve, 60_000));
    if (params.get("state") === "fail") throw new Error("Plugins unavailable (502).");
    return { plugins: params.get("state") === "empty" ? [] : plugins };
  }
  const match = url.match(/^\/api\/plugins\/([^/]+)\/request$/);
  if (match) { plugins = plugins.map((plugin) => (plugin.id === match[1] ? { ...plugin, requested: true } : plugin)); return { requested: true }; }
  return {};
}
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";
createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 24, maxWidth: 960, margin: "0 auto", boxSizing: "border-box" }}>
  <div className="ny-settings-body"><PluginCatalog api={api} /></div>
</div>);
