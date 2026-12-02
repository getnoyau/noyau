// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { backStack } from "./back-stack.js";

// Tant que `open` est vrai, le retour du téléphone appelle `close` au lieu de quitter la vue.
// Changer `generation` réinscrit la couche (ex. retour annulé par une confirmation : la couche reste ouverte).
export function useBackLayer(open, close, generation = 0) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (open ? backStack().push(() => latest.current()) : undefined), [open, generation]);
}
