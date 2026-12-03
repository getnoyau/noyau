// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import "../src/styles.css";
import "../src/design/theme-neutral.css";
import "../src/design/theme-light.css";
import "../src/design/themes.css";
import "../src/design/tokens.css";
import "../src/design/settings.css";
import "../src/design/touch.css";
import { setLanguage } from "../src/i18n.js";
import { NativePushRow } from "../src/views/native-push-row.jsx";

// Réglages > Notifications on the iPhone app, one row per push state.
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "light" ? "light" : "noyau";
if (query.get("lang") === "en") setLanguage("en");
const states = [["registered", { state: "registered", source: "relay" }], ["inactive", { state: "inactive", source: "local" }], ["unpaired", { state: "unavailable", source: "unpaired" }], ["offline", { state: "unavailable", source: "offline" }], ["checking", { state: "checking" }]];
window.clicks = [];
// Same wrappers as the app: desktop settings body, or the phone one below 760 px.
const body = innerWidth < 760 ? "ny-m-settings-body" : "ny-settings-body";
createRoot(document.getElementById("root")).render(<div className="page settings-page"><div className={body}><section className="ny-settings-section"><div className="panel settings-list">
  {states.map(([key, push]) => <NativePushRow key={key} push={push} permission={key === "unpaired" ? "local" : "default"} info="" label="Activer alertes" onNotifications={() => window.clicks.push(key)} />)}
</div></section></div></div>);
