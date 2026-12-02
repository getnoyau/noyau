// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import "../src/styles.css";
import "../src/design/theme-light.css";
import "../src/design/tokens.css";
import "../src/design/themes.css";
import { NativeAppPrompts, NativeAppSettings } from "../src/native-app-prompts.jsx";

// ?mode=rating|app|server|update|live-ui|settings, ?platform=ios|android, ?store=0 (iOS build without App Store id).
const query = new URLSearchParams(location.search); const mode = query.get("mode") || "rating";
const DAY = 24 * 60 * 60 * 1000; const now = Date.UTC(2026, 10, 30, 10);
const store = new Map(); const calls = (window.__calls = []);
if (mode === "rating") store.set("rating", { firstSeen: now - 10 * DAY, days: ["2026-11-20", "2026-11-22", "2026-11-25", "2026-11-28"] });
const runtime = {
  appVersion: "0.267.4", platform: () => query.get("platform") || "ios", now: () => now,
  readRating: () => store.get("rating") || {}, saveRating: (value) => { store.set("rating", value); window.__rating = value; },
  readUpdate: () => store.get("update") || {}, saveUpdate: (value) => store.set("update", value),
  serverInfo: async () => (mode === "app" ? { version: "0.290.0", minApp: "0.280.0" } : mode === "server" ? { version: "0.200.0", minApp: "0.200.0" } : { version: "0.267.4", minApp: "0.267.0" }),
  storeUpdate: async () => (mode === "update" || mode === "settings" ? { available: true, version: "0.268.0", immediate: false } : { available: false, version: "" }),
  installUpdate: async () => calls.push("install"), canOpenStore: () => query.get("store") !== "0",
  requestReview: async () => calls.push("review"), openReviewPage: async () => calls.push("review-page"),
};
const App = () => mode === "settings" ? <main className="settings-list" style={{ maxWidth: 720, margin: "24px auto" }}><NativeAppSettings runtime={runtime} /></main> : <main style={{ padding: 24 }}><h1>Accueil</h1><NativeAppPrompts active calm liveUiNeedsApp={mode === "live-ui" ? "0.290.0" : null} runtime={runtime} /></main>;
createRoot(document.getElementById("root")).render(<App />);
