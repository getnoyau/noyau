// SPDX-License-Identifier: AGPL-3.0-only
import { noyauConfirm } from "../dialog-host.jsx";
import { LANGUAGES } from "../i18n.js";

// Les quatre langues sous leur nom natif, comme le sélecteur du site.
export const LANGUAGE_OPTIONS = LANGUAGES.map((language) => ({ value: language.id, label: language.label, lang: language.id }));

export const CONFIRM_KEY = "noyau:confirm";

export const OSK_KEY = "noyau:osk";

// Confirmations d'app (redemarrage, changement de fournisseur): desactivables par appareil.
// Les actions destructrices gardent toujours leur garde-fou.
export async function confirmAction(message, options) {
  try {
    if (localStorage.getItem(CONFIRM_KEY) === "off") return true;
  } catch { /* stockage optionnel */ }
  return noyauConfirm(message, options);
}

export const PHYSICAL_KEY = "noyau:physical-keyboard";

// Clavier virtuel: "auto" le retient des qu'un vrai clavier a servi sur cet appareil.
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
  // Noyau Desk tourne sur le PC, clavier branche; un telephone ou une tablette n'en a pas.
  if (TOUCH_MODE) return false;
  // Un portable tactile expose aussi un pointeur fin: seul un vrai mobile n'en a aucun.
  return window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;
}

export const TOUCH_MODE = new URLSearchParams(location.search).get("touch") === "1";
