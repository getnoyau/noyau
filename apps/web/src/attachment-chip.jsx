// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { FileTypeIcon } from "./file-type-icon.jsx";
import { isImagePath } from "./message-attachments.js";
import { readProjectFile } from "./project-file-transport.js";
import { sessionAuthHeaders } from "./session-token.js";
import { tr } from "./i18n.js";

const extensionOf = (value) => /\.[A-Za-z0-9]{1,10}$/.exec(String(value || ""))?.[0].toLowerCase() || "";

// Image thumbnail of an attached file, else its type icon. `local` is a page-lifetime blob URL that dies on reload: the server copy then takes over.
function AttachmentThumb({ path, preview, local }) {
  const [localFailed, setLocalFailed] = useState(false);
  const [remote, setRemote] = useState("");
  const ref = useRef(null);
  const src = preview?.src || "";
  const image = isImagePath(path) && Boolean(src);
  const showLocal = Boolean(local) && !localFailed;
  useEffect(() => {
    setRemote("");
    if (!image || showLocal) return undefined;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    let cancelled = false; let url = "";
    const load = async () => {
      try {
        const profile = localStorage.getItem("noyau:profile") || "";
        // Same URL as the preview window, so opening it reuses these bytes.
        const blob = await readProjectFile(`${src}?inline=1${profile ? `&profile=${encodeURIComponent(profile)}` : ""}`, { headers: { ...sessionAuthHeaders(), ...(profile ? { "x-noyau-profile": profile } : {}) } });
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setRemote(url);
      } catch { /* purged or unreachable file: the type icon stays */ }
    };
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); void load(); } }, { rootMargin: "240px" });
    observer.observe(node);
    return () => { cancelled = true; observer.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [src, image, showLocal]);
  const shown = showLocal ? local : remote;
  return <span ref={ref} className="ny-attachment-thumb" aria-hidden="true">{shown ? <img src={shown} alt="" draggable={false} onError={() => (showLocal ? setLocalFailed(true) : setRemote(""))}/> : <FileTypeIcon extension={extensionOf(path)} size={18}/>}</span>;
}

// File chip of the composer and of sent messages: tapping it opens the preview; `onAnnotate` edits images; `onRemove` adds the cross.
export function AttachmentChip({ name, path, preview, local, detail, title, className = "", inlineImage = false, onOpen, onAnnotate, onRemove }) {
  const isImage = isImagePath(path);
  const mediaCard = Boolean(inlineImage && isImage && (local || preview?.src));
  const body = <>
    <AttachmentThumb path={path} preview={preview} local={local}/>
    <span className="ny-attachment-text"><span className="ny-attachment-name">{name}</span>{detail && <small>{detail}</small>}</span>
  </>;
  const canAnnotate = Boolean(onAnnotate && isImage && (local || preview?.src));
  return <span className={`ny-attachment${onRemove ? " removable" : ""}${mediaCard ? " ny-attachment-media" : ""}${className ? ` ${className}` : ""}`}>
    {preview
      ? <button type="button" className="ny-attachment-open" title={title || tr("attachment.preview", name)} aria-label={tr("attachment.preview", name)} onClick={() => onOpen(preview)}>{body}</button>
      : <span className="ny-attachment-open" title={title || name}>{body}</span>}
    {(canAnnotate || onRemove) && (
      <span className="ny-attachment-actions">
        {canAnnotate && <button type="button" className="ny-attachment-action ny-attachment-annotate" title={tr("annotator.annotateImage")} aria-label={tr("annotator.annotateName", name)} onMouseDown={(event) => event.preventDefault()} onClick={onAnnotate}><AppIcon name="edit" size={14} /></button>}
        {onRemove && <button type="button" className="ny-attachment-action ny-attachment-remove" aria-label={tr("common.remove2", name)} onMouseDown={(event) => event.preventDefault()} onClick={onRemove}><AppIcon name="close" size={14} /></button>}
      </span>
    )}
  </span>;
}
