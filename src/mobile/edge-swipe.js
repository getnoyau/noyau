// SPDX-License-Identifier: AGPL-3.0-only
// Geste retour iOS : glisser depuis le bord gauche. L'app native n'a ni bouton retour ni historique web
// (back-stack en mode natif), ce geste rend donc le « retour » d'iOS à la pile de couches.
export const EDGE_WIDTH = 24;
export const EDGE_DISTANCE = 70;

export function isEdgeBack(start, end, { edge = EDGE_WIDTH, distance = EDGE_DISTANCE } = {}) {
  if (!start || !end || start.x > edge) return false;
  const dx = end.x - start.x;
  const dy = Math.abs(end.y - start.y);
  return dx >= distance && dx > dy * 1.5;
}

// Installe l'écoute sur la fenêtre ; onBack est appelé une fois par geste reconnu. Renvoie la fonction de retrait.
export function installEdgeSwipe(onBack, win = typeof window === "undefined" ? null : window, options) {
  if (!win) return () => {};
  let start = null;
  const point = (event) => event.changedTouches?.[0] || event.touches?.[0];
  const down = (event) => {
    const touch = point(event);
    start = touch && event.touches?.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const up = (event) => {
    const touch = point(event);
    if (start && touch && isEdgeBack(start, { x: touch.clientX, y: touch.clientY }, options)) onBack();
    start = null;
  };
  const cancel = () => { start = null; };
  win.addEventListener("touchstart", down, { passive: true });
  win.addEventListener("touchend", up, { passive: true });
  win.addEventListener("touchcancel", cancel, { passive: true });
  return () => {
    win.removeEventListener("touchstart", down);
    win.removeEventListener("touchend", up);
    win.removeEventListener("touchcancel", cancel);
  };
}
