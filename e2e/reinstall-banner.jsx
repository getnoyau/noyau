// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { configurePluginViews, refreshPluginContributions, ReinstallBanner } from "../src/plugin-views.jsx";
import "../src/styles.css";
import "../src/design/theme-neutral.css";
import "../src/design/theme-light.css";
import "../src/design/themes.css";
import "../src/design/tokens.css";
import "../src/design/shell.css";

// Simulated server: the calendar reinstall failed once; the first retry fails again, the second one succeeds.
const params = new URLSearchParams(location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
let attempts = 0;
let reinstall = [{ id: "noyau-calendar", module: "calendar", error: "Catalogue injoignable.", failedAt: "2026-12-03T08:00:00Z" }];
window.apiCalls = [];
async function api(path, options = {}) {
  window.apiCalls.push({ path, method: options.method || "GET" });
  if (path === "/api/plugins/contributions") return { plugins: [], reinstall };
  if (path === "/api/plugins/reinstall") {
    attempts += 1;
    if (attempts === 1) return { results: [{ id: "noyau-calendar", reinstalled: false, error: "Le serveur du catalogue ne répond pas." }], reinstall };
    reinstall = [];
    return { results: [{ id: "noyau-calendar", reinstalled: true }], reinstall };
  }
  throw new Error("unexpected");
}
configurePluginViews(api);
void refreshPluginContributions();
createRoot(document.getElementById("root")).render(<div className="app-shell" style={{ minHeight: "100vh" }}><main className="main" style={{ width: "100%" }}><ReinstallBanner api={api} /></main></div>);
