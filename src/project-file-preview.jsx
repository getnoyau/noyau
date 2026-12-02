// SPDX-License-Identifier: AGPL-3.0-only
import { FileTypeIcon } from "./file-type-icon.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { Markdown } from "./lazy-markdown.jsx";
import { Modal } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { isNative } from "./native-mobile.js";
import { sessionAuthHeaders, sessionToken } from "./session-token.js";
import { readProjectFile } from "./project-file-transport.js";
import { PdfPreview } from "./pdf-preview.jsx";
import { PptxPreview } from "./pptx-preview.jsx";
import {
  formatFileBytes,
  getFileIcon,
  getFileCategory,
  getFileBadgeClass,
  getMimeType,
  parseCsvRows,
  detectProjectFiles,
  downloadProjectFile
} from "./project-file-utils.js";
import { tr } from "./i18n.js";

export {
  formatFileBytes,
  getFileIcon,
  getFileCategory,
  getFileBadgeClass,
  getMimeType,
  parseCsvRows,
  detectProjectFiles,
  downloadProjectFile
};

// Nouvel onglet: une adresse blob: meurt avec la fenetre qui l'a creee ; un acces signe de courte duree ouvre le fichier.
// On ouvre l'onglet tout de suite (sinon bloque comme popup), puis on y charge le fichier via un acces signe.
async function openFileInNewTab(projectId, filename, fallbackUrl) {
  const tab = window.open("about:blank", "_blank");
  try {
    const profile = localStorage.getItem("noyau:profile");
    const headers = sessionAuthHeaders();
    if (profile) headers["x-noyau-profile"] = profile;
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(filename)}/grant`, { credentials: "include", headers });
    if (!response.ok) throw new Error(String(response.status));
    const { grant } = await response.json();
    const url = `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(filename)}?inline=1&grant=${encodeURIComponent(grant)}`;
    if (tab) tab.location.href = url; else window.open(url, "_blank");
  } catch {
    if (tab) tab.location.href = fallbackUrl; else window.open(fallbackUrl, "_blank");
  }
}

export function ProjectFilePreviewModal({ file, files = [], project, onClose, onSelectFile, onDownload }) {
  const profileId = typeof localStorage !== "undefined" ? localStorage.getItem("noyau:profile") : "";
  const token = sessionToken() || "";
  const projectId = typeof project === "object" ? (project?.id || "") : (project || "");
  const ext = file?.extension || (file?.name ? `.${file.name.split(".").pop()}` : "");
  const category = getFileCategory(ext);
  const currentIndex = files.findIndex((f) => f.name === file?.name);
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < files.length - 1;

  const previewUrl = `${file?.src || `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file?.name || "")}`}?inline=1${file?.updatedAt ? `&v=${encodeURIComponent(file.updatedAt)}` : ""}${profileId ? `&profile=${encodeURIComponent(profileId)}` : ""}`;

  const [mediaPreview, setMediaPreview] = useState({ key: "", url: "", error: "", loading: true });
  const [zoomScale, setZoomScale] = useState(1);
  const [imgDimensions, setImgDimensions] = useState(null);
  const [imageState, setImageState] = useState("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => { setImageState("loading"); }, [previewUrl, retry]);

  const displayedPreviewUrl = ["image", "pdf", "slides", "audio", "video"].includes(category)
    ? (mediaPreview.key === previewUrl && mediaPreview.url ? mediaPreview.url : (isNative ? "" : previewUrl))
    : previewUrl;

  useEffect(() => {
    if (!["image", "pdf", "slides", "audio", "video"].includes(category) || !file?.name) return;
    let active = true;
    let objectUrl = "";
    setMediaPreview({ key: previewUrl, url: "", error: "", loading: true });

    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (profileId) headers["x-noyau-profile"] = profileId;

    readProjectFile(previewUrl, { headers, fresh: retry > 0 })
      .then((blob) => {
        if (!active) return;
        const mime = blob.type && blob.type !== "application/octet-stream" ? blob.type : getMimeType(ext);
        const typedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
        objectUrl = URL.createObjectURL(typedBlob);
        setMediaPreview({ key: previewUrl, url: objectUrl, blob: typedBlob, error: "", loading: false });
      })
      .catch((error) => {
        if (!active) return;
        setMediaPreview({ key: previewUrl, url: previewUrl, error: error.message, loading: false });
        setImageState((state) => (state === "ready" ? state : "error"));
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewUrl, category, profileId, file?.name, ext, token, retry]);

  const [textContent, setTextContent] = useState("");
  const [loadingText, setLoadingText] = useState(false);
  const [textError, setTextError] = useState("");
  const [copied, setCopied] = useState(false);
  // Au téléphone, sans retour à la ligne, le code sort de l'écran.
  const [wrapLines, setWrapLines] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 640px)").matches);
  const [viewMode, setViewMode] = useState("default");
  const [csvFilter, setCsvFilter] = useState("");

  useEffect(() => {
    setZoomScale(1);
    setImgDimensions(null);
    setCopied(false);
    setCsvFilter("");
    setViewMode("default");

    if (["text", "csv", "json", "markdown"].includes(category) && file?.name) {
      let active = true;
      setLoadingText(true);
      setTextError("");
      const headers = {};
      if (token) headers.authorization = `Bearer ${token}`;
      if (profileId) headers["x-noyau-profile"] = profileId;

      readProjectFile(previewUrl, { headers })
        .then(async (blob) => {
          if (!active) return;
          const txt = await blob.text();
          setTextContent(txt);
          setLoadingText(false);
        })
        .catch((err) => {
          if (active) {
            setTextError(err.message || tr("Erreur de chargement du fichier"));
            setLoadingText(false);
          }
        });

      return () => {
        active = false;
      };
    }
  }, [file?.name, category, previewUrl, profileId, token]);

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === "ArrowLeft" && hasPrev && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        onSelectFile?.(files[currentIndex - 1]);
      } else if (e.key === "ArrowRight" && hasNext && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        onSelectFile?.(files[currentIndex + 1]);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasPrev, hasNext, currentIndex, files, onSelectFile]);

  function copyText() {
    if (!textContent) return;
    navigator.clipboard?.writeText(textContent).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  }

  const csvData = useMemo(() => {
    if (category !== "csv" || !textContent) return null;
    return parseCsvRows(textContent);
  }, [category, textContent]);

  const filteredCsvRows = useMemo(() => {
    if (!csvData) return [];
    if (!csvFilter.trim()) return csvData.rows;
    const q = csvFilter.trim().toLowerCase();
    return csvData.rows.filter((row) => row.some((cell) => String(cell).toLowerCase().includes(q)));
  }, [csvData, csvFilter]);

  const formattedJson = useMemo(() => {
    if (category !== "json" || !textContent) return null;
    try {
      return JSON.stringify(JSON.parse(textContent), null, 2);
    } catch {
      return null;
    }
  }, [category, textContent]);

  const displayedText = (category === "json" && viewMode === "default" && formattedJson) ? formattedJson : textContent;
  const linesCount = displayedText ? displayedText.split("\n").length : 0;
  const lineNumbers = useMemo(() => {
    if (linesCount <= 0) return "";
    return Array.from({ length: linesCount }, (_, i) => i + 1).join("\n");
  }, [linesCount]);

  const badgeClass = getFileBadgeClass(ext);

  if (!file) return null;

  const headExtra = (
    <div className="project-file-preview-tools">
      {files.length > 1 && (
        <div className="project-file-preview-nav">
          <button type="button" className="ny-btn ny-btn--ghost project-file-preview-nav-btn" onClick={() => hasPrev && onSelectFile?.(files[currentIndex - 1])} disabled={!hasPrev} title={tr("Fichier précédent (←)")} aria-label={tr("Fichier précédent (←)")}>
            <AppIcon name="chevron-left" size={16} />
          </button>
          <span>{currentIndex + 1} / {files.length}</span>
          <button type="button" className="ny-btn ny-btn--ghost project-file-preview-nav-btn" onClick={() => hasNext && onSelectFile?.(files[currentIndex + 1])} disabled={!hasNext} title={tr("Fichier suivant (→)")} aria-label={tr("Fichier suivant (→)")}>
            <AppIcon name="chevron" size={16} />
          </button>
        </div>
      )}
      <div className="project-file-preview-actions">
        <a
          href={previewUrl}
          target="_blank"
          rel="noreferrer"
          className="ny-btn ny-btn--ghost"
          title={tr("Ouvrir dans un nouvel onglet")}
          onClick={(event) => { if (!isNative) { event.preventDefault(); (file?.src ? window.open(previewUrl, "_blank", "noopener") : openFileInNewTab(projectId, file?.name, previewUrl)); } }}
        >
          <AppIcon name="external" size={16} /><span>{tr("Ouvrir")}</span>
        </a>
        <button
          type="button"
          className="ny-btn ny-btn--ghost"
          onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(projectId, file.name)}
          title={tr("Télécharger sur l'appareil")}
        >
          <AppIcon name="download" size={16} /><span>{tr("Télécharger")}</span>
        </button>
      </div>
    </div>
  );

  return (
    <Modal onClose={onClose} size="xl" phone="full" className="project-file-preview-modal" bodyClassName="project-file-preview-body"
      title={file.name} icon={<FileTypeIcon extension={ext} size={20} />} headExtra={headExtra}
      description={<span className="project-file-preview-meta">
        <span className={`project-file-badge ${badgeClass}`}>{(ext?.replace(/^\./, "") || "fichier").toUpperCase()}</span>
        <span>{file.sizeFormatted || formatFileBytes(file.size)}</span>
        {imgDimensions && <span> · {imgDimensions.w} × {imgDimensions.h} px</span>}
        {linesCount > 0 && <span> · {linesCount} {tr(linesCount > 1 ? "lignes" : "ligne")}</span>}
      </span>}>
          {category === "image" && (
            <div className="project-file-preview-image-container">
              {imageState === "loading" && (mediaPreview.loading || displayedPreviewUrl) && (
                <div className="project-file-preview-loading" role="status">{tr("Chargement de l'image…")}</div>
              )}
              {imageState === "error" && (
                <div className="project-file-preview-image-error" role="alert">
                  <p>{tr("L'image n'a pas pu être chargée.")}{mediaPreview.error ? ` ${mediaPreview.error}` : ""}</p>
                  <button type="button" className="ghost" onClick={() => setRetry((value) => value + 1)}>{tr("Réessayer")}</button>
                </div>
              )}
              {displayedPreviewUrl && (
                <img
                  key={`${displayedPreviewUrl}-${retry}`}
                  src={displayedPreviewUrl}
                  alt={file.name}
                  className="project-file-preview-image"
                  hidden={imageState !== "ready"}
                  style={{ transform: `scale(${zoomScale})` }}
                  onLoad={(e) => {
                    setImgDimensions({ w: e.target.naturalWidth, h: e.target.naturalHeight });
                    setImageState("ready");
                  }}
                  onError={() => { if (!mediaPreview.loading) setImageState("error"); }}
                />
              )}
              <div className="project-file-preview-image-toolbar">
                <button type="button" onClick={() => setZoomScale((s) => Math.max(0.25, s - 0.25))} title={tr("Zoom arrière")}>－</button>
                <span>{Math.round(zoomScale * 100)}%</span>
                <button type="button" onClick={() => setZoomScale((s) => Math.min(4, s + 0.25))} title={tr("Zoom avant")}>＋</button>
                <button type="button" onClick={() => setZoomScale(1)} title={tr("Taille réelle (100%)")}>100%</button>
              </div>
            </div>
          )}

          {category === "pdf" && (mediaPreview.key === previewUrl && mediaPreview.blob
            ? <PdfPreview blob={mediaPreview.blob} name={file.name} />
            : mediaPreview.key === previewUrl && !mediaPreview.loading && !isNative
              ? <iframe src={`${previewUrl}#toolbar=1`} title={file.name} className="project-file-preview-iframe" />
              : <div className="project-file-preview-loading">{mediaPreview.error ? tr("Aperçu PDF impossible : {0}", mediaPreview.error) : tr("Chargement du PDF…")}</div>)}

          {category === "slides" && (mediaPreview.key === previewUrl && mediaPreview.blob
            ? <PptxPreview blob={mediaPreview.blob} name={file.name} />
            : <div className="project-file-preview-loading">{mediaPreview.error ? tr("Aperçu de la présentation impossible : {0}", mediaPreview.error) : tr("Chargement de la présentation…")}</div>)}

          {category === "audio" && (
            <div className="project-file-preview-media-container">
              <div className="project-file-preview-audio-card">
                <i><AppIcon name="volume" size={24} /></i>
                <strong>{file.name}</strong>
                <audio controls src={displayedPreviewUrl || undefined} autoPlay={false} />
              </div>
            </div>
          )}

          {category === "video" && (
            <div className="project-file-preview-media-container">
              <video controls playsInline src={displayedPreviewUrl || undefined} className="project-file-preview-video" autoPlay={false} />
            </div>
          )}

          {["text", "csv", "json", "markdown"].includes(category) && (
            <>
              <div className="project-file-preview-subbar">
                <div className="project-file-preview-subbar-left">
                  {category === "csv" && (
                    <>
                      <button
                        type="button"
                        className={viewMode !== "raw" ? "active" : ""}
                        onClick={() => setViewMode("default")}
                      >
                        {tr("Tableau (")}{csvData?.rows?.length || 0})
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("Brut (CSV)")}
                      </button>
                      {viewMode !== "raw" && (
                        <input
                          type="search"
                          placeholder={tr("Filtrer les lignes…")}
                          value={csvFilter}
                          onChange={(e) => setCsvFilter(e.target.value)}
                          className="project-file-preview-search"
                        />
                      )}
                    </>
                  )}
                  {category === "markdown" && (
                    <>
                      <button
                        type="button"
                        className={viewMode !== "raw" ? "active" : ""}
                        onClick={() => setViewMode("default")}
                      >
                        {tr("Rendu")}
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("Source")}
                      </button>
                    </>
                  )}
                  {category === "json" && formattedJson && (
                    <>
                      <button
                        type="button"
                        className={viewMode === "default" ? "active" : ""}
                        onClick={() => setViewMode("default")}
                      >
                        {tr("Formaté")}
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("Brut")}
                      </button>
                    </>
                  )}
                </div>
                <div className="project-file-preview-subbar-right">
                  {/* Le tableau CSV et le Markdown rendu n'ont pas de lignes de code à replier. */}
                  {!(["csv", "markdown"].includes(category) && viewMode !== "raw") && (
                    <button
                      type="button"
                      className={`ghost ${wrapLines ? "active" : ""}`}
                      onClick={() => setWrapLines((w) => !w)}
                      title={tr("Retour à la ligne automatique")}
                    >
                      {tr("Retour à la ligne")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    onClick={copyText}
                    title={tr("Copier le contenu dans le presse-papiers")}
                  >
                    {copied ? tr("Copié !") : tr("Copier le texte")}
                  </button>
                </div>
              </div>

              {loadingText && (
                <div className="project-file-preview-loading">{tr("Chargement du contenu…")}</div>
              )}
              {textError && (
                <div className="project-file-preview-error">
                  <p>{textError}</p>
                  <button type="button" onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(project?.id, file.name)}>
                    {tr("Télécharger plutôt le fichier")}
                  </button>
                </div>
              )}

              {!loadingText && !textError && category === "csv" && viewMode !== "raw" && csvData && (
                <div className="project-file-preview-csv-container">
                  <table className="project-file-preview-table">
                    <thead>
                      <tr>
                        <th className="row-num">#</th>
                        {csvData.headers.map((h, i) => (
                          <th key={i}>{h || `Col ${i + 1}`}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCsvRows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td className="row-num">{rIdx + 1}</td>
                          {csvData.headers.map((_, cIdx) => (
                            <td key={cIdx}>{row[cIdx] ?? ""}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filteredCsvRows.length === 0 && (
                    <div className="project-file-preview-table-empty">
                      {tr("Aucune ligne ne correspond au filtre «")}{" "}{csvFilter} »
                    </div>
                  )}
                </div>
              )}

              {!loadingText && !textError && category === "markdown" && viewMode !== "raw" && (
                <div className="project-file-preview-markdown">
                  {/* Images exclues : un chemin relatif du fichier pointerait vers l'application. */}
                  <Markdown skipHtml disallowedElements={["img"]} unwrapDisallowed>{textContent}</Markdown>
                </div>
              )}

              {!loadingText && !textError && (category === "csv" || category === "markdown" ? viewMode === "raw" : true) && (
                <div className="project-file-preview-code-container">
                  <pre className="project-file-preview-line-numbers" aria-hidden="true">
                    {lineNumbers}
                  </pre>
                  <pre className={`project-file-preview-code${wrapLines ? " wrapped" : ""}`}>
                    <code>{displayedText}</code>
                  </pre>
                </div>
              )}
            </>
          )}

          {category === "other" && (
            <div className="project-file-preview-unsupported">
              <span className="project-file-preview-unsupported-icon"><FileTypeIcon extension={ext} size={40}/></span>
              <h3>{file.name}</h3>
              <p>
                {tr("L'aperçu direct de ce type de fichier (")}<strong>{ext || "binaire"}</strong>{tr(") n'est pas pris en charge dans le navigateur.")}
              </p>
              <div className="project-file-preview-unsupported-actions">
                <button type="button" className="primary" onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(project?.id, file.name)}>
                  {tr("↓ Télécharger (")}{file.sizeFormatted || formatFileBytes(file.size)})
                </button>
                <a href={previewUrl} target="_blank" rel="noreferrer" className="ghost" onClick={(event) => { if (!isNative) { event.preventDefault(); (file?.src ? window.open(previewUrl, "_blank", "noopener") : openFileInNewTab(projectId, file?.name, previewUrl)); } }}>
                  {tr("↗ Tenter l'ouverture dans un nouvel onglet")}
                </a>
              </div>
            </div>
          )}
    </Modal>
  );
}
