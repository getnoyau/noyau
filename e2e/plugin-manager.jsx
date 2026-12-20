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

// Simulated server: Calendar (built in, on), Groceries (built in, off, with AI), Budget (signed registry install, update pending),
// and a signed registry listing Budget, Calendar and a not yet installed Weather. ?registry=fail and ?registry=slow simulate the catalog.
const params = new URLSearchParams(window.location.search);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const plugin = (id, name, module, permissions, enabled, extra = {}) => ({
  id, name, module, version: "1.0.0", description: `${name} for the household: plans, lists and reminders in one place.`, author: { name: "Noyau" }, license: "AGPL-3.0-only", icon: svg,
  kind: "bundled", verified: true, featured: false, installed: true, enabled, availability: "members", compatible: true, noyau: ">=0.228.0",
  permissions: permissions.map(permissionInfo), contributes: { views: 1, widgets: 1 }, features: [{ kind: "view", label: name }, { kind: "widget", label: `${name} today` }],
  settings: [], requests: [], installedAt: "2026-11-20T10:00:00Z", updatedAt: "2026-11-20T10:00:00Z", ...extra,
});
let plugins = [
  plugin("noyau-calendar", "Calendar", "calendar", ["todos:read", "projects:read"], true),
  { ...plugin("noyau-groceries", "Groceries", "groceries", ["notifications", "ai:complete"], false, { contributes: { views: 1, tools: 2, offline: 1 } }), ai: { enabled: true } },
  plugin("noyau-budget", "Budget", "budget", ["network:api.enablebanking.com", "notifications"], true, { kind: "community", source: { kind: "registry", id: "noyau-budget", version: "1.0.0" }, contributes: { views: 1, schedules: 1 } }),
];
const release = (id, name, version, description, permissions, extra = {}) => ({
  id, name, description, repository: `https://github.com/getnoyau/${id}`, categories: ["home"], maintainers: ["noyau"], version, license: "AGPL-3.0-only", noyau: ">=0.228.0",
  publishedAt: "2026-12-01T00:00:00Z", permissions: permissions.map(permissionInfo), versions: [{ version, publishedAt: "2026-12-01T00:00:00Z" }, { version: "1.0.0", publishedAt: "2026-11-01T00:00:00Z" }],
  signed: true, compatible: true, installed: null, update: false, contributes: {}, icon: null, ...extra,
});
const registry = () => [
  release("noyau-budget", "Budget", "1.1.0", "Monthly spending, savings and linked bank accounts.", ["network:api.enablebanking.com", "notifications", "storage:large"], { contributes: { views: 1, schedules: 1 }, installed: "1.0.0", update: plugins.find((item) => item.id === "noyau-budget").version === "1.0.0" }),
  release("noyau-weather", "Weather", "2.0.0", "Forecast widget for the home screen and an agent tool that answers weather questions.", ["network:api.open-meteo.com"], { categories: ["productivity"], contributes: { widgets: 1, tools: 1 }, icon: svg, installed: plugins.find((item) => item.id === "noyau-weather")?.version || null }),
];
let agentAccess = false;
let automatic = false;
window.apiCalls = [];
const fail = (message) => Object.assign(new Error(message), { status: 422 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function api(url, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  window.apiCalls.push({ url, method, body });
  if (url === "/api/plugins") return { plugins: plugins.map(({ module: _module, ...rest }) => rest), problems: [] };
  if (url === "/api/plugins/agent-access") {
    if (method === "PUT" && params.get("agents") === "fail") throw fail("The setting could not be saved.");
    if (method === "PUT") agentAccess = body.enabled;
    return { enabled: agentAccess };
  }
  if (url.startsWith("/api/plugins/updates")) {
    if (method === "PUT") automatic = body.automatic;
    return { automatic, updates: [] };
  }
  if (url === "/api/plugins/registry") {
    if (params.get("registry") === "slow") await wait(60_000);
    if (params.get("registry") === "fail") throw new Error("Plugin catalog unavailable (502).");
    return { plugins: registry() };
  }
  if (url === "/api/config") return { modules: Object.fromEntries(plugins.map((item) => [item.module, item.installed && item.enabled])) };
  if (url === "/api/plugins/install/preview") {
    const entry = registry().find((item) => item.id === body.id);
    const current = plugins.find((item) => item.id === body.id);
    return { preview: { token: `t-${body.id}`, id: entry.id, name: entry.name, version: entry.version, description: entry.description, author: { name: "Noyau" }, license: entry.license, verified: true, compatible: true, noyau: entry.noyau,
      permissions: entry.permissions.map((permission) => ({ ...permission, added: Boolean(current) && !current.permissions.some((item) => item.id === permission.id) })),
      features: [{ kind: "widget", label: `${entry.name} today` }, { kind: "tool", label: "forecast" }], warnings: [], replaces: current ? current.version : null } };
  }
  if (url === "/api/plugins/install/confirm") {
    const entry = registry().find((item) => `t-${item.id}` === body.token);
    if (entry.permissions.some((permission) => !body.acceptedPermissions.includes(permission.id))) throw fail("Permissions to accept.");
    const installed = plugin(entry.id, entry.name, entry.id, entry.permissions.map((permission) => permission.id), true, { version: entry.version, kind: "community", source: { kind: "registry", id: entry.id, version: entry.version }, contributes: { widgets: 1, tools: 1 }, icon: null });
    plugins = [...plugins.filter((item) => item.id !== entry.id), installed];
    return { plugin: installed };
  }
  if (url.startsWith("/api/plugins/install/") && method === "DELETE") return { discarded: true };
  const match = url.match(/^\/api\/plugins\/([^/]+)(\/install)?$/);
  const update = (changes) => { plugins = plugins.map((item) => (item.id === match[1] ? { ...item, ...changes } : item)); return { plugin: plugins.find((item) => item.id === match[1]) }; };
  if (match && method === "PATCH") return update("ai" in body ? { ai: { enabled: body.ai } } : body);
  if (match && method === "DELETE") return update({ installed: false, enabled: false });
  if (match?.[2] && method === "POST") {
    const wanted = plugins.find((item) => item.id === match[1]).permissions.map((permission) => permission.id);
    if (wanted.some((permission) => !body.acceptedPermissions.includes(permission))) throw fail("Permissions to accept.");
    return update({ installed: true, enabled: true });
  }
  return {};
}
document.documentElement.dataset.theme = params.get("theme") === "light" ? "light" : "noyau";
setModules({ calendar: true, groceries: false, budget: true });

function Nav() {
  useModules();
  return <nav aria-label="Views" data-testid="nav">{[["calendar", "Calendar"], ["groceries", "Groceries"], ["finances", "Budget"]].filter(([id]) => moduleEnabled(id === "finances" ? "budget" : id)).map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}</nav>;
}

createRoot(document.getElementById("root")).render(<div className="page settings-page" style={{ padding: 24, maxWidth: 960, margin: "0 auto", boxSizing: "border-box" }}>
  <Nav />
  <div className="ny-settings-body"><div className="nyadm"><PluginManager api={api} /></div></div>
</div>);
