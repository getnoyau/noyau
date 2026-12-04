// SPDX-License-Identifier: AGPL-3.0-only
import { applyAppearance } from "../appearance.js";
import { tr } from "../i18n.js";

const THEME_KEY = "noyau:theme";
export const THEMES = {
  noyau: { label: tr("app.noyauTheme"), terminal: { background: "#080b0a", foreground: "#d9e0dc", cursor: "#b8ff5e", selectionBackground: "#31551f88" } },
  light: { label: tr("app.lightTheme"), terminal: { background: "#fafafa", foreground: "#18181b", cursor: "#3f7d12", selectionBackground: "#3f7d1233" } },
  "moving-castle": { label: tr("common.castle"), terminal: { background: "#0f1119", foreground: "#eeeae3", cursor: "#e1b047", selectionBackground: "#e1b04744" } },
};

function paintThemeColor(value) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", value === "moving-castle" ? "#0f1119" : value === "light" ? "#fafafa" : "#000000");
}

export function applyTheme(theme, appearance) {
  const chosen = THEMES[theme] ? theme : "noyau";
  paintThemeColor(applyAppearance(chosen, appearance));
  try { localStorage.setItem(THEME_KEY, chosen); } catch { /* stockage optionnel */ }
}

if (typeof window !== "undefined") window.addEventListener("noyau:theme-resolved", (event) => paintThemeColor(event.detail));

export function applyInstallIdentity(profile) {
  if (!profile) return;
  document.querySelector('link[rel="manifest"]')?.setAttribute("href", `${import.meta.env.BASE_URL || "/"}manifest.webmanifest?profile=${encodeURIComponent(profile.id)}`);
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute("content", profile.primary ? tr("common.noyau") : `Noyau · ${profile.name}`);
}
