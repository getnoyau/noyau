// SPDX-License-Identifier: AGPL-3.0-only
// Offline mode bench: real client (IndexedDB, queue, merge) and real badge; the server is simulated
// by page.route in e2e/offline.spec.mjs, the cut-off by context.setOffline.
import React from "react";
import { createRoot } from "react-dom/client";
import { createOfflineClient } from "../apps/web/src/offline/offline-client.js";
import { SyncStatus, setSyncClient } from "../apps/web/src/offline/sync-status.jsx";
import { tr } from "../apps/web/src/i18n.js";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/shell.css";
import "../apps/web/src/command-palette.css";
import "../apps/web/src/mobile/mobile.css";
import "../apps/web/src/mobile/home.css";
import { HomeComposer } from "../apps/web/src/mobile/home-composer.jsx";

const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
document.body.style.margin = "0";

async function transport(path, { method = "GET", body } = {}) {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined ? { body } : {}) });
  // As offlineTransport() in app/api.js: a page in place of the answer.
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => { if (response.ok) throw Object.assign(new TypeError("Failed to fetch"), { isAnswerReplaced: true }); return {}; }) };
}
async function online(path, options = {}) {
  const response = await transport(path, options);
  if (!response.ok) throw Object.assign(new Error(response.body?.error || `HTTP ${response.status}`), { status: response.status, body: response.body });
  return response.body;
}

const client = createOfflineClient({ transport, scope: () => `e2e-${params.get("run") || "0"}`, tr });
client.start();
setSyncClient(client);
window.offline = client;
window.api = (path, options = {}) => client.call(path, options, (nextPath = path, nextOptions = options) => online(nextPath, nextOptions));
window.ready = (async () => { await client.ready(); await window.api("/api/todos"); await client.prefetchNotes(true); return true; })();

// ?home: the phone home's shortcut row and its request field, as in mobile-dashboard.jsx.
function PhoneHome() {
  return <div className="mobile-dashboard ny-home" style={{ minHeight: "100vh", padding: "200px 16px 0", background: "var(--ny-canvas)", color: "var(--ny-text)" }}>
    <nav className="mobile-home-quick"><SyncStatus compact/><button type="button" className="ghost mobile-home-search" aria-label="Search"/></nav>
    <HomeComposer api={window.api}/>
  </div>;
}
function Harness() {
  return <div style={{ minHeight: "100vh", background: "var(--ny-canvas)", color: "var(--ny-text)" }}>
    <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 52, padding: "0 16px", borderBottom: "1px solid var(--ny-border-subtle)" }}>
      <strong>Noyau</strong>
      <div style={{ display: "flex", gap: 4 }}><SyncStatus compact={params.has("compact")}/></div>
    </header>
  </div>;
}
createRoot(document.getElementById("root")).render(params.has("home") ? <PhoneHome/> : <Harness/>);
