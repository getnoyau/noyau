// SPDX-License-Identifier: AGPL-3.0-only
import React, { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "./i18n.js";
import { Modal } from "./ui/modal.jsx";
import "./user-avatar.css";

const OUTPUT = 512;
const VIEWPORT = 240;
const MAX_ZOOM = 4;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const ACCEPT = "image/png,image/jpeg,image/webp";

// Server avatar URLs carry s=<size>; demo or blob URLs are used as they are.
export function avatarSrc(url, size = 128) {
  if (!url || !url.startsWith("/api/")) return url;
  const [path, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  params.set("s", String(size));
  return `${path}?${params}`;
}

export const initialOf = (name) => (String(name || "").trim()[0] || "?").toUpperCase();

// Inside an existing avatar badge: the account's photo, or its initial when there is none or it fails to load.
export function AvatarFace({ url, name, size = 128, fallback }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url || failed) return fallback ?? initialOf(name);
  return <img className="ny-avatar-photo" src={avatarSrc(url, size)} alt="" draggable={false} decoding="async" onError={() => setFailed(true)} />;
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Square crop: the image always covers the frame; zoom keeps the centre, dragging moves it.
function useCrop(image) {
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const base = image ? VIEWPORT / Math.min(image.naturalWidth, image.naturalHeight) : 1;
  const fit = useCallback((zoom, x, y) => {
    const scale = base * zoom;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    return { zoom, x: clamp(x, VIEWPORT - width, 0), y: clamp(y, VIEWPORT - height, 0) };
  }, [base, image]);
  useEffect(() => {
    if (!image) return;
    const scale = base;
    setView({ zoom: 1, x: (VIEWPORT - image.naturalWidth * scale) / 2, y: (VIEWPORT - image.naturalHeight * scale) / 2 });
  }, [image, base]);
  const zoomTo = (zoom) => setView((current) => {
    const next = clamp(zoom, 1, MAX_ZOOM);
    const before = base * current.zoom;
    const after = base * next;
    const cx = (VIEWPORT / 2 - current.x) / before;
    const cy = (VIEWPORT / 2 - current.y) / before;
    return fit(next, VIEWPORT / 2 - cx * after, VIEWPORT / 2 - cy * after);
  });
  const moveBy = (dx, dy) => setView((current) => fit(current.zoom, current.x + dx, current.y + dy));
  return { view, scale: base * view.zoom, zoomTo, moveBy };
}

function AvatarCropModal({ file, onCancel, onSave }) {
  const [image, setImage] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const drag = useRef(null);
  const { view, scale, zoomTo, moveBy } = useCrop(image);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const element = new Image();
    let live = true;
    element.onload = () => { if (live) setImage(element); };
    element.onerror = () => { if (live) setError(tr("Image illisible.")); };
    element.src = url;
    return () => { live = false; URL.revokeObjectURL(url); };
  }, [file]);

  const save = async () => {
    if (!image) return;
    setBusy(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT;
      canvas.height = OUTPUT;
      const side = VIEWPORT / scale;
      canvas.getContext("2d").drawImage(image, -view.x / scale, -view.y / scale, side, side, 0, 0, OUTPUT, OUTPUT);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error(tr("Image illisible."));
      await onSave(blob);
    } catch (failure) {
      setError(failure.message || tr("Échec de l'envoi."));
      setBusy(false);
    }
  };

  const onPointerDown = (event) => {
    if (!image) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event) => {
    if (!drag.current) return;
    moveBy(event.clientX - drag.current.x, event.clientY - drag.current.y);
    drag.current = { x: event.clientX, y: event.clientY };
  };
  const endDrag = () => { drag.current = null; };
  const onKeyDown = (event) => {
    const step = event.shiftKey ? 40 : 10;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[event.key]) { event.preventDefault(); moveBy(...moves[event.key]); }
    else if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomTo(view.zoom + 0.2); }
    else if (event.key === "-") { event.preventDefault(); zoomTo(view.zoom - 0.2); }
  };

  return (
    <Modal onClose={onCancel} size="sm" className="ny-avatar-crop" dismissible={!busy} title={tr("Recadrer la photo")} description={tr("Glisse pour déplacer, zoome pour ajuster.")}
      actions={[{ label: tr("Annuler"), onClick: onCancel, variant: "ghost", disabled: busy }, { label: busy ? tr("Envoi…") : tr("Enregistrer"), onClick: save, variant: "primary", disabled: !image || busy, busy }]}>
      <div className="ny-avatar-crop-stage">
        <div className="ny-avatar-crop-frame" style={{ "--ny-avatar-crop": `${VIEWPORT}px` }} tabIndex={0} role="img" aria-label={tr("Aperçu du recadrage : flèches pour déplacer, + et − pour zoomer")}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={onKeyDown}
          onWheel={(event) => { if (image) zoomTo(view.zoom - event.deltaY * 0.002); }}>
          {image && <img src={image.src} alt="" draggable={false} style={{ width: image.naturalWidth * scale, height: image.naturalHeight * scale, transform: `translate(${view.x}px, ${view.y}px)` }} />}
          {!image && !error && <span className="ny-avatar-crop-wait" role="status">{tr("Chargement…")}</span>}
        </div>
        <label className="ny-avatar-zoom">
          <span>{tr("Zoom")}</span>
          <input type="range" min="1" max={MAX_ZOOM} step="0.01" value={view.zoom} disabled={!image || busy} onChange={(event) => zoomTo(Number(event.target.value))} />
        </label>
        {error && <p className="ny-avatar-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

// Réglages > Mon compte: round photo, Change (files, and the camera on phones), Remove.
export function AvatarEditor({ api, profile, onChanged }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(undefined);
  const files = useRef(null);
  const camera = useRef(null);
  const url = preview === undefined ? profile?.avatarUrl : preview;
  useEffect(() => setPreview(undefined), [profile?.avatarUrl]);
  if (!profile) return null;
  const base = `/api/profiles/${encodeURIComponent(profile.id)}/avatar`;

  const choose = (event) => {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setError("");
    if (!/^image\//.test(picked.type) || picked.type === "image/svg+xml") return setError(tr("Format non pris en charge : PNG, JPEG ou WebP."));
    if (picked.size > MAX_INPUT_BYTES) return setError(tr("Image trop lourde."));
    setFile(picked);
  };
  const upload = async (blob) => {
    const form = new FormData();
    form.append("avatar", blob, "avatar.jpg");
    const result = await api(base, { method: "POST", body: form });
    setPreview(result?.avatarUrl ?? result?.profile?.avatarUrl ?? null);
    setFile(null);
    await onChanged?.();
  };
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await api(base, { method: "DELETE" });
      setPreview(null);
      await onChanged?.();
    } catch (failure) {
      setError(failure.message || tr("Échec de la suppression."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="setting-field-row my-account-field ny-avatar-row">
      <div>
        <strong>{tr("Photo de profil")}</strong>
        <small>{tr("Visible par les autres comptes, à la place de ton initiale.")}</small>
        {error && <small className="ny-avatar-error" role="alert">{error}</small>}
      </div>
      <div className="ny-avatar-controls">
        <span className={`ny-avatar-preview${url ? " has-photo" : ""}`} aria-hidden="true"><AvatarFace url={url} name={profile.name} size={256} /></span>
        <span className="ny-avatar-actions">
          <button type="button" className="ghost" disabled={busy} onClick={() => files.current?.click()}>{tr("Changer")}</button>
          <button type="button" className="ghost ny-avatar-camera" disabled={busy} onClick={() => camera.current?.click()}>{tr("Appareil photo")}</button>
          {url && <button type="button" className="ghost" disabled={busy} onClick={remove}>{tr("Retirer")}</button>}
        </span>
        <input ref={files} type="file" accept={ACCEPT} hidden onChange={choose} aria-label={tr("Choisir une photo")} />
        <input ref={camera} type="file" accept="image/*" capture="user" hidden onChange={choose} aria-label={tr("Prendre une photo")} />
      </div>
      {file && <AvatarCropModal file={file} onCancel={() => setFile(null)} onSave={upload} />}
    </article>
  );
}
