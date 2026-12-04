// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/theme-light.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/auth-screens.css";
import "../apps/web/src/design/touch.css";
import { BiometricBoundary } from "../apps/web/src/native-biometric.jsx";
localStorage.setItem("noyau:profile", "owner");
const query = new URLSearchParams(location.search);
document.documentElement.dataset.theme = query.get("theme") === "light" ? "light" : "noyau";
window.testNow = 1000000; window.logoLoads = 0;
// Face ID enabled: going to the background shows the privacy cover, coming back within 5 minutes reopens without a prompt.
const runtime = {
  isNative: true, now: () => window.testNow, nativeServer: () => "https://home.example",
  client: () => ({ record: async () => ({ id: "device", label: "Face ID · ios" }), unlock: async () => { if (query.has("lock")) throw Object.assign(new Error("cancel"), { code: "CANCELLED" }); } }),
  passwordFallback: async () => {},
  app: { addListener: async (_, callback) => { window.setAppState = callback; return { remove() {} }; } },
};
const canvas = document.createElement("canvas"); canvas.width = canvas.height = 96;
const context = canvas.getContext("2d"); context.fillStyle = "#b79cff"; context.fillRect(0, 0, 96, 96);
canvas.toBlob((blob) => {
  const src = URL.createObjectURL(blob);
  const agents = ["Atlas", "Orbit", "Helix"];
  createRoot(document.getElementById("root")).render(<BiometricBoundary runtime={runtime}>
    <div className="mobile-home-agents">{agents.map((name) => <button type="button" key={name} className="mobile-home-agent"><span className="mobile-home-agent-icon"><span className="agent-icon project-logo"><img className="resume-logo" src={src} alt="" decoding="sync" onLoad={() => window.logoLoads++} /></span></span><strong>{name}</strong></button>)}</div>
  </BiometricBoundary>);
});
