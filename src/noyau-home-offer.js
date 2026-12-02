// SPDX-License-Identifier: AGPL-3.0-only
// Offer Noyau Connect once a phone reaches Noyau only at home (Wi-Fi pairing or LAN QR code), then rarely: a dismissal waits 30 days.
const KEY = "noyau:home-offer";
export const OFFER_PAUSE_MS = 30 * 86400_000;

export function readOffer(storage = globalThis.localStorage) {
  try { const value = JSON.parse(storage?.getItem(KEY) || "null"); return value && typeof value === "object" ? value : {}; } catch { return {}; }
}

function writeOffer(state, storage) {
  try { storage?.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or forbidden: the offer simply shows again */ }
  return state;
}

export function noteLocalConnection(now = Date.now(), storage = globalThis.localStorage) {
  const state = readOffer(storage);
  return state.localAt ? state : writeOffer({ ...state, localAt: now }, storage);
}

export function dismissOffer(now = Date.now(), storage = globalThis.localStorage) {
  return writeOffer({ ...readOffer(storage), dismissedAt: now }, storage);
}

export function offerDue(state, { now = Date.now(), enabled = false, onHomeServer = false } = {}) {
  if (!enabled || onHomeServer || !state?.localAt) return false;
  return !state.dismissedAt || now - state.dismissedAt >= OFFER_PAUSE_MS;
}

export const OPEN_NOYAU_HOME_EVENT = "noyau:open-noyau-home";
export const openNoyauHome = () => window.dispatchEvent(new Event(OPEN_NOYAU_HOME_EVENT));
