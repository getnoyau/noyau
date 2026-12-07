// SPDX-License-Identifier: AGPL-3.0-only
import { noyauConfirm } from "../dialog-host.jsx";
import { LANGUAGES } from "../i18n.js";

// The four languages under their native name, like the site's picker.
export const LANGUAGE_OPTIONS = LANGUAGES.map((language) => ({ value: language.id, label: language.label, lang: language.id }));

export const CONFIRM_KEY = "noyau:confirm";

export const OSK_KEY = "noyau:osk";

// App confirmations (restart, provider switch): can be turned off per device.
// Destructive actions always keep their safeguard.
export async function confirmAction(message, options) {
  try {
    if (localStorage.getItem(CONFIRM_KEY) === "off") return true;
  } catch { /* stockage optionnel */ }
  return noyauConfirm(message, options);
}

export const PHYSICAL_KEY = "noyau:physical-keyboard";

// Virtual keyboard: "auto" keeps it as soon as a real keyboard has been used on this device.
export function oskMode() {
  try { return localStorage.getItem(OSK_KEY) || "auto"; } catch { return "auto"; }
}

function physicalKeyboardSeen() {
  try { return localStorage.getItem(PHYSICAL_KEY) === "1"; } catch { return false; }
}

export function markPhysicalKeyboard() {
  try { localStorage.setItem(PHYSICAL_KEY, "1"); } catch { /* stockage optionnel */ }
}

export function wantsOnScreenKeyboard() {
  const mode = oskMode();
  if (mode === "always") return true;
  if (mode === "never") return false;
  if (physicalKeyboardSeen()) return false;
  // Noyau Desk runs on the PC, keyboard plugged in; a phone or tablet has none.
  if (TOUCH_MODE) return false;
  // A touch laptop also exposes a fine pointer: only a real mobile has none.
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

export const TOUCH_MODE = new URLSearchParams(location.search).get("touch") === "1";
