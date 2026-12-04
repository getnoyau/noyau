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

const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
document.body.style.margin = "0";

async function transport(path, { method = "GET", body } = {}) {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, ...(body !== undefined ? { body } : {}) });
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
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

function Harness() {
  return <div style={{ minHeight: "100vh", background: "var(--ny-canvas)", color: "var(--ny-text)" }}>
    <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 52, padding: "0 16px", borderBottom: "1px solid var(--ny-border-subtle)" }}>
      <strong>Noyau</strong>
      <div style={{ display: "flex", gap: 4 }}><SyncStatus compact={params.has("compact")}/></div>
    </header>
  </div>;
}
createRoot(document.getElementById("root")).render(<Harness/>);
