// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";

// Rendu HTML des diapositives dans le navigateur (pptx-preview, chargé à la demande) : aucun LibreOffice côté serveur.
export function PptxPreview({ blob, name }) {
  const container = useRef(null);
  const [state, setState] = useState({ loading: true, error: "", count: 0 });

  useEffect(() => {
    if (!blob || !container.current) return undefined;
    let cancelled = false;
    let previewer = null;
    const host = container.current;
    host.replaceChildren();
    setState({ loading: true, error: "", count: 0 });
    (async () => {
      const { init } = await import("pptx-preview");
      if (cancelled) return;
      const width = Math.max(240, Math.min(host.clientWidth - 24, 1000));
      previewer = init(host, { width, height: Math.round(width * 9 / 16), mode: "list" });
      await previewer.preview(await blob.arrayBuffer());
      if (!cancelled) setState({ loading: false, error: "", count: previewer.slideCount });
    })().catch((error) => {
      if (!cancelled) setState({ loading: false, error: error?.message || tr("Présentation illisible."), count: 0 });
    });
    return () => {
      cancelled = true;
      try { previewer?.destroy(); } catch { /* déjà démonté */ }
      host.replaceChildren();
    };
  }, [blob, name]);

  return <div className="pdf-preview pptx-preview">
    {state.loading && <div className="project-file-preview-loading">{tr("Chargement de la présentation…")}</div>}
    {state.error && <div className="project-file-preview-error">{tr("Aperçu de la présentation impossible :")}{" "}{state.error}</div>}
    <div ref={container} className="pptx-preview-slides" aria-label={name} />
  </div>;
}
