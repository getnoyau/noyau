// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/design/themes.css";
import { NativeAppPrompts, NativeAppSettings } from "../apps/web/src/native-app-prompts.jsx";
import { NoyauHomeSettings } from "../apps/web/src/noyau-home-finder.jsx";

// ?mode=rating|app|server|update|live-ui|settings|home-offer (&home=active|trial|ios|none|out), ?platform=ios|android, ?store=0 (iOS build without App Store id).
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
// Noyau Connect offer: the phone reached Noyau over Wi-Fi a moment ago.
const homeOffer = { enabled: () => true, onHomeServer: () => false, read: () => store.get("offer") || { localAt: now - 1000 }, dismiss: (at) => { store.set("offer", { localAt: now - 1000, dismissedAt: at }); calls.push("offer-later"); }, open: () => calls.push("open-home") };
const homeState = query.get("home") || "none";
const homeClient = { relay: "https://relay.getnoyau.com", signedIn: () => homeState !== "out", account: async () => ({ email: "alice@example.com", instances: [], subscription: homeState === "none" ? { active: false, status: "none" } : { active: true, status: homeState === "trial" ? "trialing" : "active", source: homeState === "ios" ? "ios" : "stripe" } }) };
const App = () => mode === "settings" ? <main className="settings-list" style={{ maxWidth: 720, margin: "24px auto" }}><NoyauHomeSettings client={homeClient} open={() => calls.push("open-home")} openLink={(url) => calls.push(url)} /><NativeAppSettings runtime={runtime} /></main> : <main style={{ padding: 24 }}><h1>Accueil</h1><NativeAppPrompts active calm liveUiNeedsApp={mode === "live-ui" ? "0.290.0" : null} runtime={runtime} homeOffer={mode === "home-offer" ? homeOffer : undefined} /></main>;
createRoot(document.getElementById("root")).render(<App />);
