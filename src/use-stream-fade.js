// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect } from "react";

// Réponse en cours d'écriture : chaque nouveau bloc (paragraphe, liste, code) apparaît en fondu.
// Seuls les blocs ajoutés après coup sont marqués ; l'ouverture d'une conversation ne rejoue rien.
export function useStreamFade(ref, active) {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root || typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        node.classList.add("ny-stream-in");
        node.addEventListener("animationend", () => node.classList.remove("ny-stream-in"), { once: true });
      }
    });
    observer.observe(root, { childList: true });
    return () => observer.disconnect();
  }, [ref, active]);
}
