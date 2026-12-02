// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Rangée d'actions : en ligne tant que tout tient, sinon repli des outils secondaires (« Plus d'outils »).
// `contentKey` change quand des boutons apparaissent ou disparaissent : on retente alors la rangée complète avant d'afficher.
// Retour en ligne seulement si le conteneur s'est élargi depuis l'échec : le mode compact peut libérer de la place autour
// de la rangée (nom raccourci, avatar masqué) sans faire osciller l'affichage.
export function useFitRow(ref, contentKey) {
  const [compact, setCompact] = useState(false);
  const compactRef = useRef(false);
  const need = useRef(0);
  const failedAt = useRef(0);
  compactRef.current = compact;
  const measure = useCallback(() => {
    const row = ref.current;
    if (!row || !row.clientWidth) return;
    if (!compactRef.current) {
      if (row.scrollWidth > row.clientWidth + 1) { need.current = row.scrollWidth; failedAt.current = row.parentElement?.clientWidth || 0; compactRef.current = true; setCompact(true); }
    } else if (need.current && row.clientWidth >= need.current && (row.parentElement?.clientWidth || 0) > failedAt.current) { compactRef.current = false; setCompact(false); }
  }, [ref]);
  useLayoutEffect(() => { need.current = 0; failedAt.current = 0; compactRef.current = false; setCompact(false); }, [contentKey]);
  useLayoutEffect(measure, [measure, compact, contentKey]);
  useEffect(() => {
    const row = ref.current;
    if (!row || typeof ResizeObserver === "undefined") return undefined;
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(later);
    resize.observe(row);
    if (row.parentElement) resize.observe(row.parentElement);
    // Libellé du moteur chargé après coup, puce d'autorisation qui change : la rangée peut s'allonger sans changer de taille.
    const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(later);
    mutation?.observe(row, { childList: true, subtree: true, characterData: true });
    document.fonts?.ready?.then(later).catch(() => {});
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation?.disconnect(); };
  }, [ref, measure]);
  return compact;
}
