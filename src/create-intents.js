// SPDX-License-Identifier: AGPL-3.0-only
// "+ New" menu requests aimed at a view that may not be mounted yet: kept until the view consumes them.
export const CREATE_INTENT_EVENT = "noyau:create-intent";
const pending = new Set();

export function requestCreate(kind, detail = null) {
  pending.add(kind);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CREATE_INTENT_EVENT, { detail: { kind, ...(detail || {}) } }));
}

export function consumeCreate(kind) {
  if (!pending.has(kind)) return false;
  pending.delete(kind);
  return true;
}

// Calls run() once on mount if the intent is pending, then on every later request of that kind.
export function listenCreate(kind, run) {
  if (consumeCreate(kind)) run();
  if (typeof window === "undefined") return () => {};
  const onIntent = (event) => { if (event.detail?.kind === kind && consumeCreate(kind)) run(event.detail); };
  window.addEventListener(CREATE_INTENT_EVENT, onIntent);
  return () => window.removeEventListener(CREATE_INTENT_EVENT, onIntent);
}
