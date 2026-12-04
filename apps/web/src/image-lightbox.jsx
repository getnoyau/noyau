// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import "./image-lightbox.css";

const OPEN_EVENT = "noyau:lightbox";
const SWIPE_PX = 50;

// Image d'une réponse : vignette cadrée ; un clic ouvre la visionneuse sur toutes les images de cette réponse.
export function MarkdownImage({ node, src, alt, title, ...props }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <span className="ny-image-missing" title={src || undefined}><AppIcon name="image" size={13}/>{alt || tr("common.imageUnavailable")}</span>;
  function open(event) {
    event.preventDefault();
    const scope = event.currentTarget.closest(".agent-chat-markdown") || document;
    const buttons = [...scope.querySelectorAll("button.ny-image-thumb")];
    const images = buttons.map((button) => ({ src: button.dataset.src, alt: button.dataset.alt || "" }));
    window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { images, index: Math.max(0, buttons.indexOf(event.currentTarget)), opener: event.currentTarget } }));
  }
  return <button type="button" className="ny-image-thumb" data-src={src} data-alt={alt || ""} onClick={open} aria-label={alt ? tr("common.enlargeImage2", alt) : tr("common.enlargeImage")}>
    <img {...props} src={src} alt={alt || ""} title={title} loading="lazy" decoding="async" onError={() => setBroken(true)}/>
  </button>;
}

// Several viewers can be mounted (conversation, project modules): only the first one mounted answers.
const viewers = [];
export function openLightbox(images, index = 0, opener = null) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { images, index, opener } }));
}

export function ImageLightbox() {
  const [state, setState] = useState(null);
  const [zoom, setZoom] = useState(false);
  const dialog = useRef(null);
  const opener = useRef(null);
  const touch = useRef(null);
  useEffect(() => {
    const token = {};
    viewers.push(token);
    const onOpen = (event) => { if (viewers[0] !== token) return; opener.current = event.detail.opener; setZoom(false); setState({ images: event.detail.images, index: event.detail.index }); };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => { window.removeEventListener(OPEN_EVENT, onOpen); viewers.splice(viewers.indexOf(token), 1); };
  }, []);
  const close = useCallback(() => { setState(null); opener.current?.focus?.(); }, []);
  const go = useCallback((step) => { setZoom(false); setState((old) => old && { ...old, index: (old.index + step + old.images.length) % old.images.length }); }, []);
  useEffect(() => {
    if (!state) return undefined;
    dialog.current?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.key === "ArrowRight") go(1);
      else if (event.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [state ? 1 : 0, close, go]);
  if (!state) return null;
  const { images, index } = state;
  const image = images[index];
  const many = images.length > 1;
  return createPortal(<div className="ny-lightbox" role="dialog" aria-modal="true" aria-label={tr("image.imageViewer")} tabIndex={-1} ref={dialog}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    onTouchStart={(event) => { touch.current = event.touches[0]?.clientX ?? null; }}
    onTouchEnd={(event) => { const start = touch.current; const end = event.changedTouches[0]?.clientX; touch.current = null; if (many && start != null && end != null && Math.abs(end - start) > SWIPE_PX && !zoom) go(end < start ? 1 : -1); }}>
    <header className="ny-lightbox-bar">
      <span className="ny-lightbox-count">{many ? `${index + 1} / ${images.length}` : ""}</span>
      <span className="ny-lightbox-caption" title={image.alt}>{image.alt}</span>
      <a className="ny-lightbox-button" href={image.src} target="_blank" rel="noopener noreferrer" aria-label={tr("common.openNewTab")} title={tr("common.openNewTab")}><AppIcon name="external" size={16}/></a>
      <button type="button" className="ny-lightbox-button" onClick={close} aria-label={tr("common.close")} title={tr("common.close")}><AppIcon name="close" size={16}/></button>
    </header>
    <figure className={`ny-lightbox-stage${zoom ? " zoomed" : ""}`} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <img key={image.src} src={image.src} alt={image.alt} onClick={() => setZoom(!zoom)} title={zoom ? tr("common.fitScreen") : tr("image.actualSize")}/>
    </figure>
    {many && <>
      <button type="button" className="ny-lightbox-nav previous" onClick={() => go(-1)} aria-label={tr("image.previousImage")}><AppIcon name="arrowUp" size={18}/></button>
      <button type="button" className="ny-lightbox-nav next" onClick={() => go(1)} aria-label={tr("image.nextImage")}><AppIcon name="arrowUp" size={18}/></button>
      <div className="ny-lightbox-strip">{images.map((item, position) => <button type="button" key={`${item.src}-${position}`} className={position === index ? "active" : ""} aria-current={position === index || undefined} aria-label={tr("image.image", position + 1)} onClick={() => { setZoom(false); setState({ images, index: position }); }}><img src={item.src} alt=""/></button>)}</div>
    </>}
  </div>, document.body);
}
