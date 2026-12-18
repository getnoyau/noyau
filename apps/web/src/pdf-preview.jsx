// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
// Static import: in dev, the dynamic "?url" form returns the worker module instead of its address.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const MAX_PAGES = 60;

// Canvas rendering via pdf.js: the blob iframe is blocked by the CSP and the Android WebView does not display PDFs.
export function PdfPreview({ blob, name }) {
  const container = useRef(null);
  const [state, setState] = useState({ loading: true, error: "", pages: 0, total: 0 });

  useEffect(() => {
    if (!blob || !container.current) return undefined;
    let cancelled = false;
    let loadingTask = null;
    const host = container.current;
    host.replaceChildren();
    setState({ loading: true, error: "", pages: 0, total: 0 });
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      loadingTask = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false });
      const documentProxy = await loadingTask.promise;
      const total = documentProxy.numPages;
      const count = Math.min(total, MAX_PAGES);
      const ratio = window.devicePixelRatio || 1;
      for (let index = 1; index <= count && !cancelled; index += 1) {
        const page = await documentProxy.getPage(index);
        const base = page.getViewport({ scale: 1 });
        const width = Math.max(240, Math.min(host.clientWidth - 24, 1000));
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        const canvas = document.createElement("canvas");
        canvas.className = "pdf-preview-page";
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
        canvas.setAttribute("aria-label", `${name} — page ${index}`);
        host.append(canvas);
        await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport }).promise;
        if (!cancelled) setState({ loading: index < count, error: "", pages: index, total });
      }
    })().catch((error) => {
      if (!cancelled) setState({ loading: false, error: error?.message || tr("common.unreadablePdf"), pages: 0, total: 0 });
    });
    return () => {
      cancelled = true;
      // pdf.js 6: only the loading task exposes destroy().
      void loadingTask?.destroy().catch(() => {});
    };
  }, [blob, name]);

  return <div className="pdf-preview">
    {state.loading && !state.pages && <div className="project-file-preview-loading">{tr("common.loadingPdf")}</div>}
    {state.error && <div className="project-file-preview-error">{tr("pdf.pdfPreviewUnavailable")}{" "}{state.error}</div>}
    <div ref={container} className="pdf-preview-pages" />
    {state.total > MAX_PAGES && <p className="pdf-preview-more">{state.total - MAX_PAGES}{" "}{tr("pdf.morePagesDownloadFileRead")}</p>}
  </div>;
}
