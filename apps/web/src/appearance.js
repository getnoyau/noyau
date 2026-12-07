// SPDX-License-Identifier: AGPL-3.0-only
// Per-profile appearance: theme following the device, accent, density, font, thread width and text size. Set on <html>, re-read by apps/web/public/theme-boot.js on first render.
export const APPEARANCE_KEY = "noyau:appearance";
export const DEFAULT_APPEARANCE = Object.freeze({ mode: "theme", accent: null, density: "comfortable", font: "default", threadWidth: "comfort", threadText: "default", persona: "developer" });
export const ACCENTS = ["#b8ff5e", "#5ee6c8", "#60a5fa", "#a78bfa", "#f472b6", "#f87171", "#f5a524", "#e1b047"];
// Setup profile (ROLE_PRESETS): only "developer" sees git, diffs and raw tool names by default.
export const PERSONAS = ["developer", "builder", "team"];
const HEX = /^#[0-9a-f]{6}$/i;

export function normalizeAppearance(value) {
  const input = value && typeof value === "object" ? value : {};
  return {
    mode: input.mode === "system" ? "system" : "theme",
    accent: HEX.test(String(input.accent || "")) ? String(input.accent).toLowerCase() : null,
    density: ["compact", "comfortable", "spacious"].includes(input.density) ? input.density : "comfortable",
    font: ["default", "system", "serif", "mono"].includes(input.font) ? input.font : "default",
    threadWidth: ["comfort", "wide", "full"].includes(input.threadWidth) ? input.threadWidth : "comfort",
    threadText: ["small", "default", "large"].includes(input.threadText) ? input.threadText : "default",
    persona: PERSONAS.includes(input.persona) ? input.persona : "developer",
  };
}

// In system mode, a light device gives the light theme; a dark device keeps the chosen dark theme (Noyau if the choice was light).
export function resolveTheme(theme, appearance, prefersDark) {
  if (normalizeAppearance(appearance).mode !== "system") return theme;
  if (!prefersDark) return "light";
  return theme === "light" ? "noyau" : theme;
}

const channel = (hex, index) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
const linear = (value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
export function luminance(hex) {
  const [r, g, b] = [0, 1, 2].map((index) => linear(channel(hex, index)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// On a light background, an overly bright accent is darkened until it stays readable (contrast >= 3:1 on white).
export function accentFor(hex, theme) {
  if (!HEX.test(String(hex || ""))) return null;
  let color = hex.toLowerCase();
  if (theme === "light") {
    let factor = 1;
    while (luminance(color) > 0.3 && factor > 0.3) {
      factor -= 0.05;
      color = `#${[0, 1, 2].map((index) => Math.round(parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) * factor).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return { color, contrast: luminance(color) > 0.35 ? "#0a0d0c" : "#ffffff" };
}

let current = { theme: "noyau", appearance: DEFAULT_APPEARANCE };
let media = null;

function storedAppearance() {
  try { return normalizeAppearance(JSON.parse(localStorage.getItem(APPEARANCE_KEY) || "null")); } catch { return { ...DEFAULT_APPEARANCE }; }
}

function paint() {
  const root = document.documentElement;
  const prefersDark = media ? media.matches : true;
  const resolved = resolveTheme(current.theme, current.appearance, prefersDark);
  root.dataset.theme = resolved;
  root.dataset.density = current.appearance.density;
  root.dataset.font = current.appearance.font;
  root.dataset.threadWidth = current.appearance.threadWidth;
  root.dataset.threadText = current.appearance.threadText;
  root.dataset.persona = current.appearance.persona;
  window.dispatchEvent(new CustomEvent("noyau:persona", { detail: current.appearance.persona }));
  const accent = accentFor(current.appearance.accent, resolved);
  if (accent) { root.style.setProperty("--green", accent.color); root.style.setProperty("--ny-accent-contrast", accent.contrast); root.dataset.accent = "custom"; }
  else { root.style.removeProperty("--green"); root.style.removeProperty("--ny-accent-contrast"); delete root.dataset.accent; }
  return resolved;
}

// theme: theme chosen by the profile. appearance missing: keep the last known one (theme change only).
export function applyAppearance(theme, appearance) {
  if (typeof window === "undefined") return theme;
  if (!media && window.matchMedia) {
    media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => { const resolved = paint(); window.dispatchEvent(new CustomEvent("noyau:theme-resolved", { detail: resolved })); });
  }
  current = { theme, appearance: appearance === undefined ? (current.loaded ? current.appearance : storedAppearance()) : normalizeAppearance(appearance) };
  current.loaded = true;
  try { localStorage.setItem(APPEARANCE_KEY, JSON.stringify(current.appearance)); } catch { /* stockage optionnel */ }
  return paint();
}

export function currentAppearance() {
  return current.loaded ? current.appearance : storedAppearance();
}

export const isTechnicalPersona = (persona) => persona !== "builder" && persona !== "team";
