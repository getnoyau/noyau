// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import PluginManager from "../apps/web/src/plugins/manager.jsx";
import { moduleEnabled, setModules, useModules } from "../apps/web/src/app-modules.js";
import { permissionInfo } from "../packages/shared/plugin-manifest.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/design/settings.css";
import "../apps/web/src/admin-center.css";
import "../apps/web/src/design/touch.css";

// Simulated server: the three built-in plugins, Calendrier on, Courses and Budget off (fresh install).
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="5" width="18" height="16" rx="2"/></svg>';
const plugin = (id, name, module, permissions, enabled) => ({ id, name, module, version: "1.0.0", description: `${name} pour Atlas.`, author: { name: "Noyau" }, license: "AGPL-3.0-only", icon: svg, kind: "bundled", verified: true, featured: false, installed: true, enabled, availability: "members", compatible: true, noyau: ">=0.228.0", permissions: permissions.map(permissionInfo) });
let plugins = [
  plugin("noyau-budget", "Budget", "budget", ["network:api.enablebanking.com", "notifications"], false),
  plugin("noyau-calendar", "Calendrier", "calendar", ["todos:read", "projects:read"], true),
  { ...plugin("noyau-groceries", "Courses", "groceries", ["notifications", "ai:complete"], false), ai: { enabled: true } },
];
window.apiCalls = [];
const fail = (message) => Object.assign(new Error(message), { status: 422 });
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  if (url === "/api/plugins") return { plugins: plugins.map(({ module: _module, ...rest }) => rest), problems: [] };
  if (url === "/api/config") return { modules: Object.fromEntries(plugins.map((item) => [item.module, item.installed && item.enabled])) };
  const match = url.match(/^\/api\/plugins\/([^/]+)(\/install)?$/);
  const update = (changes) => { plugins = plugins.map((item) => (item.id === match[1] ? { ...item, ...changes } : item)); return { plugin: plugins.find((item) => item.id === match[1]) }; };
  if (match && method === "PATCH") return update("ai" in body ? { ai: { enabled: body.ai } } : body);
  if (match && method === "DELETE") return update({ installed: false, enabled: false });
  if (match?.[2] && method === "POST") {
    const wanted = plugins.find((item) => item.id === match[1]).permissions.map((permission) => permission.id);
    if (wanted.some((permission) => !body.acceptedPermissions.includes(permission))) throw fail("Permissions à accepter.");
    return update({ installed: true, enabled: true });
  }
  return {};
}
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get("theme") === "light" ? "light" : "noyau";
setModules({ calendar: true, groceries: false, budget: false });

function Nav() {
  useModules();
  return <nav aria-label="Vues" data-testid="nav">{[["calendar", "Calendrier"], ["groceries", "Courses"], ["finances", "Budget"]].filter(([id]) => moduleEnabled(id === "finances" ? "budget" : id)).map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>;
}

createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 24, maxWidth: 880, margin: "0 auto", boxSizing: "border-box" }}>
  <Nav />
  <div className="ny-settings-body"><div className="nyadm"><PluginManager api={api} /></div></div>
</div>);
