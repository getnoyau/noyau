// SPDX-License-Identifier: AGPL-3.0-only
// Retour du téléphone (bouton Android, geste retour du navigateur) : ferme d'abord la couche ouverte la plus récente
// (feuille, liste des fils, fil). Web : une seule entrée d'historique sentinelle, remise tant qu'il reste des couches,
// pour ne jamais enchaîner history.back() et pushState (ordre non garanti par les navigateurs).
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
    // Retour demandé par l'interface (Échap) : sur le web on consomme l'entrée sentinelle, pour ne pas allonger l'historique.
    request() {
      if (!native && armed && hist && stack.length) { hist.back(); return true; }
      return this.back();
    },
    // popstate (web) ou backButton (natif). Renvoie true si une couche ou le repli a traité le retour.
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

// Un seul écouteur popstate pour toute l'application, quel que soit le nombre d'écrans qui en ont besoin.
let listeners = 0;
const onPopState = () => backStack().back();
export function listenBack() {
  if (!listeners++) globalThis.addEventListener?.("popstate", onPopState);
  return () => { if (!--listeners) globalThis.removeEventListener?.("popstate", onPopState); };
}

export const requestBack = () => backStack().request();
