// SPDX-License-Identifier: AGPL-3.0-only
import { useRef } from "react";
import { hapticTick } from "./haptics.js";

export const LONG_PRESS_MS = 480;
const SLOP = 10;

// Appui long au doigt : iOS n'émet pas « contextmenu » sur un bouton. Un geste qui bouge (balayage, défilement) annule.
export function useLongPress(onLong, { delay = LONG_PRESS_MS } = {}) {
  const state = useRef({ timer: 0, x: 0, y: 0, fired: 0 });
  const cancel = () => { clearTimeout(state.current.timer); state.current.timer = 0; };
  return {
    onPointerDown(event) {
      if (event.pointerType === "mouse" || event.button > 0) return;
      cancel();
      const { clientX, clientY } = event;
      Object.assign(state.current, { x: clientX, y: clientY });
      state.current.timer = setTimeout(() => {
        state.current.timer = 0;
        state.current.fired = Date.now();
        hapticTick(true);
        onLong({ type: "contextmenu", clientX, clientY });
      }, delay);
    },
    onPointerMove(event) {
      if (state.current.timer && Math.hypot(event.clientX - state.current.x, event.clientY - state.current.y) > SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Le clic qui suit l'appui long n'ouvre pas le fil ; le « contextmenu » natif d'Android ne double pas le menu.
    onClickCapture(event) {
      if (Date.now() - state.current.fired < 800) { event.preventDefault(); event.stopPropagation(); }
    },
    onContextMenu(event, fallback) {
      if (Date.now() - state.current.fired < 800) { event.preventDefault(); return; }
      fallback?.(event);
    },
  };
}
