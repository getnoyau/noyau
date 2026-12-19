// SPDX-License-Identifier: AGPL-3.0-only
import { FileTypeIcon } from "./file-type-icon.jsx";
import React, { useEffect, useMemo, useState } from "react";
import { Markdown } from "./lazy-markdown.jsx";
import { Modal } from "./ui/modal.jsx";
import { AppIcon } from "./app-icon.jsx";
import { isNative, shareNativeProjectFile } from "./native-mobile.js";
import { sessionAuthHeaders, sessionToken } from "./session-token.js";
import { readProjectFile } from "./project-file-transport.js";
import { PdfPreview } from "./pdf-preview.jsx";
import { ZoomableImage } from "./zoomable-image.jsx";
import { PptxPreview } from "./pptx-preview.jsx";
import { HtmlViewer } from "./html-viewer.jsx";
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

// New tab: a blob: URL dies with the window that created it; a short-lived signed access opens the file.
// The tab opens right away (otherwise blocked as a popup), then the file loads there via a signed access.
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
  // On phone, without wrapping, code runs off the screen.
  const [wrapLines, setWrapLines] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 640px)").matches);
  const [viewMode, setViewMode] = useState("default");
  const [csvFilter, setCsvFilter] = useState("");

  useEffect(() => {
    setImgDimensions(null);
    setCopied(false);
    setCsvFilter("");
    setViewMode("default");

    if (["text", "csv", "json", "markdown", "html"].includes(category) && file?.name) {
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
            setTextError(err.message || tr("projects.fileLoadingError"));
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
  // In the app a new tab does not exist: the share sheet offers Quick Look, saving and "Open in...".
  const openNatively = async () => {
    try {
      const blob = mediaPreview.key === previewUrl && mediaPreview.blob ? mediaPreview.blob : await readProjectFile(previewUrl, { headers: { ...sessionAuthHeaders(), ...(profileId ? { "x-noyau-profile": profileId } : {}) } });
      await shareNativeProjectFile(blob, file.name);
    } catch { /* the user closed the sheet or the file is gone */ }
  };

  if (!file) return null;

  const nav = files.length > 1 && (
    <div className="project-file-preview-nav">
      <button type="button" className="ny-btn ny-btn--ghost project-file-preview-nav-btn" onClick={() => hasPrev && onSelectFile?.(files[currentIndex - 1])} disabled={!hasPrev} title={tr("projects.previousFile")} aria-label={tr("projects.previousFile")}>
        <AppIcon name="chevron-left" size={16} />
      </button>
      <span>{currentIndex + 1} / {files.length}</span>
      <button type="button" className="ny-btn ny-btn--ghost project-file-preview-nav-btn" onClick={() => hasNext && onSelectFile?.(files[currentIndex + 1])} disabled={!hasNext} title={tr("projects.nextFile")} aria-label={tr("projects.nextFile")}>
        <AppIcon name="chevron" size={16} />
      </button>
    </div>
  );

  const headExtra = (
    <div className="project-file-preview-tools">
      {nav}
      <div className="project-file-preview-actions">
        <a
          href={previewUrl}
          target="_blank"
          rel="noreferrer"
          className="ny-btn ny-btn--ghost"
          title={tr("common.openNewTab")}
          onClick={(event) => { event.preventDefault(); if (isNative) openNatively(); else if (file?.src) window.open(previewUrl, "_blank", "noopener"); else openFileInNewTab(projectId, file?.name, previewUrl); }}
        >
          <AppIcon name="external" size={16} /><span>{tr("common.open")}</span>
        </a>
        <button
          type="button"
          className="ny-btn ny-btn--ghost"
          onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(projectId, file.name)}
          title={tr("projects.downloadDevice")}
        >
          <AppIcon name="download" size={16} /><span>{tr("common.download")}</span>
        </button>
      </div>
    </div>
  );

  const meta = (
    <span className="project-file-preview-meta">
      <span className={`project-file-badge ${badgeClass}`}>{(ext?.replace(/^\./, "") || "fichier").toUpperCase()}</span>
      <span>{file.sizeFormatted || formatFileBytes(file.size)}</span>
      {imgDimensions && <span>{imgDimensions.w} × {imgDimensions.h} px</span>}
      {linesCount > 0 && <span>{linesCount} {tr(linesCount > 1 ? "lines" : "line")}</span>}
    </span>
  );

  if (category === "html") {
    return <HtmlViewer html={textContent} title={file.name} fileName={file.name} icon={<FileTypeIcon extension={ext} size={20} />} description={meta}
      headExtra={nav && <div className="project-file-preview-tools">{nav}</div>} loading={loadingText} error={textError}
      projectId={file.src ? projectId : ""} onClose={onClose} onDownload={() => onDownload ? onDownload(file.name) : downloadProjectFile(projectId, file.name)} />;
  }

  return (
    <Modal onClose={onClose} size="xl" phone="full" className="project-file-preview-modal" bodyClassName="project-file-preview-body"
      title={file.name} icon={<FileTypeIcon extension={ext} size={20} />} headExtra={headExtra}
      description={meta}>
          {category === "image" && (
            <div className="project-file-preview-image-container">
              {imageState === "loading" && (mediaPreview.loading || displayedPreviewUrl) && (
                <div className="project-file-preview-loading" role="status">{tr("projects.loadingImage")}</div>
              )}
              {imageState === "error" && (
                <div className="project-file-preview-image-error" role="alert">
                  <p>{tr("projects.imageCouldNotLoaded")}{mediaPreview.error ? ` ${mediaPreview.error}` : ""}</p>
                  <button type="button" className="ghost" onClick={() => setRetry((value) => value + 1)}>{tr("common.retry")}</button>
                </div>
              )}
              {displayedPreviewUrl && (
                <ZoomableImage
                  key={`${displayedPreviewUrl}-${retry}`}
                  src={displayedPreviewUrl}
                  alt={file.name}
                  hidden={imageState !== "ready"}
                  onLoad={(e) => {
                    setImgDimensions({ w: e.target.naturalWidth, h: e.target.naturalHeight });
                    setImageState("ready");
                  }}
                  onError={() => { if (!mediaPreview.loading) setImageState("error"); }}
                />
              )}
            </div>
          )}

          {category === "pdf" && (mediaPreview.key === previewUrl && mediaPreview.blob
            ? <PdfPreview blob={mediaPreview.blob} name={file.name} />
            : mediaPreview.key === previewUrl && !mediaPreview.loading && !isNative
              ? <iframe src={`${previewUrl}#toolbar=1`} title={file.name} className="project-file-preview-iframe" />
              : <div className="project-file-preview-loading">{mediaPreview.error ? tr("projects.pdfPreviewUnavailable", mediaPreview.error) : tr("common.loadingPdf")}</div>)}

          {category === "slides" && (mediaPreview.key === previewUrl && mediaPreview.blob
            ? <PptxPreview blob={mediaPreview.blob} name={file.name} />
            : <div className="project-file-preview-loading">{mediaPreview.error ? tr("projects.presentationPreviewUnavailable", mediaPreview.error) : tr("common.loadingPresentation")}</div>)}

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
                        {tr("projects.table")}{csvData?.rows?.length || 0})
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("projects.rawCsv")}
                      </button>
                      {viewMode !== "raw" && (
                        <input
                          type="search"
                          placeholder={tr("projects.filterRows")}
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
                        {tr("projects.rendered")}
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("common.source")}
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
                        {tr("projects.formatted")}
                      </button>
                      <button
                        type="button"
                        className={viewMode === "raw" ? "active" : ""}
                        onClick={() => setViewMode("raw")}
                      >
                        {tr("projects.raw")}
                      </button>
                    </>
                  )}
                </div>
                <div className="project-file-preview-subbar-right">
                  {/* The CSV table and rendered Markdown have no code lines to fold. */}
                  {!(["csv", "markdown"].includes(category) && viewMode !== "raw") && (
                    <button
                      type="button"
                      className={`ghost ${wrapLines ? "active" : ""}`}
                      onClick={() => setWrapLines((w) => !w)}
                      title={tr("projects.automaticWordWrap")}
                    >
                      {tr("common.wordWrap")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    onClick={copyText}
                    title={tr("projects.copyContentClipboard")}
                  >
                    {copied ? tr("common.copied2") : tr("projects.copyText")}
                  </button>
                </div>
              </div>

              {loadingText && (
                <div className="project-file-preview-loading">{tr("projects.loadingContent")}</div>
              )}
              {textError && (
                <div className="project-file-preview-error">
                  <p>{textError}</p>
                  <button type="button" onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(project?.id, file.name)}>
                    {tr("projects.downloadFileInstead")}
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
                          <th key={i}>{h || tr("projects.columnNumber", i + 1)}</th>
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
                      {tr("projects.noRowsMatchFilter")}{" "}{csvFilter} »
                    </div>
                  )}
                </div>
              )}

              {!loadingText && !textError && category === "markdown" && viewMode !== "raw" && (
                <div className="project-file-preview-markdown">
                  {/* Images excluded: a relative path in the file would point to the app. */}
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
                {tr("projects.directPreviewFileType")}<strong>{ext || tr("projects.binaryType")}</strong>{tr("projects.notSupportedBrowser")}
              </p>
              <div className="project-file-preview-unsupported-actions">
                <button type="button" className="primary" onClick={() => onDownload ? onDownload(file.name) : downloadProjectFile(project?.id, file.name)}>
                  {tr("projects.download")}{file.sizeFormatted || formatFileBytes(file.size)})
                </button>
                <a href={previewUrl} target="_blank" rel="noreferrer" className="ghost" onClick={(event) => { event.preventDefault(); if (isNative) openNatively(); else if (file?.src) window.open(previewUrl, "_blank", "noopener"); else openFileInNewTab(projectId, file?.name, previewUrl); }}>
                  {tr("projects.tryOpeningNewTab")}
                </a>
              </div>
            </div>
          )}
    </Modal>
  );
}
