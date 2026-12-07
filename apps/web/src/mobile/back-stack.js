// SPDX-License-Identifier: AGPL-3.0-only
// Phone back (Android button, browser back gesture): closes the most recently opened layer first
// (sheet, thread list, thread). Web: a single sentinel history entry, re-pushed while layers remain,
// so history.back() and pushState are never chained (browsers do not guarantee their order).
export function createBackStack({ history: hist = globalThis.history, native = false } = {}) {
  const stack = [];
  let armed = false;
  let fallback = null;
  const arm = () => { if (native || armed || !hist || !stack.length) return; hist.pushState({ ...(hist.state || {}), nyBack: true }, ""); armed = true; };
  return {
    get size() { return stack.length; },
    push(close) {
      const entry = { close };
      stack.push(entry);
      arm();
      return () => { const index = stack.indexOf(entry); if (index >= 0) stack.splice(index, 1); };
    },
    setFallback(handler) { fallback = handler; },
    // Back requested by the UI (Escape): on the web, consume the sentinel entry so history does not grow.
    request() {
      if (!native && armed && hist && stack.length) { hist.back(); return true; }
      return this.back();
    },
    // popstate (web) or backButton (native). Returns true if a layer or the fallback handled the back.
    back() {
      armed = false;
      const entry = stack.pop();
      if (entry) { entry.close(); arm(); return true; }
      return Boolean(fallback?.());
    },
  };
}

let shared = null;
export function backStack() {
  if (!shared) shared = createBackStack({ native: Boolean(globalThis.Capacitor?.isNativePlatform?.()) });
  return shared;
}

// A single popstate listener for the whole app, however many screens need it.
let listeners = 0;
const onPopState = () => backStack().back();
export function listenBack() {
  if (!listeners++) globalThis.addEventListener?.("popstate", onPopState);
  return () => { if (!--listeners) globalThis.removeEventListener?.("popstate", onPopState); };
}

export const requestBack = () => backStack().request();
