// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useState } from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";
import { sessionToken } from "./session-token.js";

// Images et pièces jointes des notes (/api/notes/files/…) : chargées avec la session (jeton et profil),
// car une balise <img> n'envoie pas l'en-tête d'authentification de l'application native.
export const NOTE_FILE_PREFIX = "/api/notes/files/";
export const isNoteFile = (url) => typeof url === "string" && url.startsWith(NOTE_FILE_PREFIX);

const cache = new Map();
const CACHE_SIZE = 80;

const session = () => {
  const read = (key) => { try { return localStorage.getItem(key) || ""; } catch { return ""; } };
  return { token: sessionToken(), profile: read("noyau:profile") };
};

export const NOTE_FILE_MAX_BYTES = 20 * 1024 * 1024;

// Nom lisible pour une capture collée (le presse-papiers la nomme « image.png »).
export function uploadName(file, now = new Date()) {
  const name = String(file?.name || "");
  if (name && !/^image\.(png|jpe?g|gif|webp)$/i.test(name)) return name;
  const ext = (/^image\/(png|jpeg|gif|webp)$/.exec(file?.type || "")?.[1] || "png").replace("jpeg", "jpg");
  const pad = (value) => String(value).padStart(2, "0");
  return `capture-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.${ext}`;
}

// Envoi d'un fichier vers une note, avec progression (fetch n'en donne pas pour l'envoi).
export function uploadNoteFile(file, noteId, { name = uploadName(file), onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const { token, profile } = session();
    const form = new FormData();
    form.append("noteId", noteId);
    form.append("file", file, name);
    const request = new XMLHttpRequest();
    request.open("POST", NOTE_FILE_PREFIX.replace(/\/$/, ""));
    request.withCredentials = true;
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    if (profile) request.setRequestHeader("X-Noyau-Profile", profile);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(event.loaded / event.total); };
    request.onload = () => {
      let body = {};
      try { body = JSON.parse(request.responseText || "{}"); } catch {}
      if (request.status >= 200 && request.status < 300) resolve(body);
      else reject(new Error(body.error ? tr(body.error) : tr("common.error2", request.status)));
    };
    request.onerror = () => reject(new Error(tr("notes.uploadFailedCheckConnection")));
    request.send(form);
  });
}

function fetchNoteFile(url) {
  if (cache.has(url)) return cache.get(url);
  const pending = (async () => {
    const { token, profile } = session();
    const response = await fetch(url, { credentials: "include", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(profile ? { "X-Noyau-Profile": profile } : {}) } });
    if (!response.ok) throw new Error(String(response.status));
    return URL.createObjectURL(await response.blob());
  })();
  cache.set(url, pending);
  pending.catch(() => cache.delete(url));
  if (cache.size > CACHE_SIZE) {
    const [oldest, value] = cache.entries().next().value;
    cache.delete(oldest);
    value.then((blob) => URL.revokeObjectURL(blob), () => {});
  }
  return pending;
}

export function useNoteFile(url) {
  const [state, setState] = useState({ src: "", failed: false });
  useEffect(() => {
    let alive = true;
    setState({ src: "", failed: false });
    fetchNoteFile(url).then((src) => alive && setState({ src, failed: false }), () => alive && setState({ src: "", failed: true }));
    return () => { alive = false; };
  }, [url]);
  return state;
}

const nameOf = (url) => { try { return decodeURIComponent(url.split("/").pop() || ""); } catch { return url.split("/").pop() || ""; } };

export function NoteImage({ src, alt }) {
  const { src: blob, failed } = useNoteFile(src);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (!zoom) return undefined;
    const close = (event) => { if (event.key === "Escape") setZoom(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [zoom]);
  if (failed) return <span className="nyn-file-missing"><AppIcon name="image" size={13}/>{tr("common.imageUnavailable")}{alt ? ` · ${alt}` : ""}</span>;
  if (!blob) return <span className="nyn-image-loading" role="img" aria-label={alt || tr("common.image")}/>;
  return <>
    <button type="button" className="nyn-image" onClick={() => setZoom(true)} aria-label={tr("common.enlargeImage")}><img src={blob} alt={alt || ""} loading="lazy"/></button>
    {zoom && <span className="nyn-lightbox" role="dialog" aria-modal="true" aria-label={alt || tr("common.image")} onClick={() => setZoom(false)}>
      <img src={blob} alt={alt || ""}/>
      <button type="button" aria-label={tr("common.close")} onClick={() => setZoom(false)}><AppIcon name="close" size={16}/></button>
    </span>}
  </>;
}

export function NoteAttachment({ href, children }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = nameOf(href);
  async function open() {
    setBusy(true);
    setFailed(false);
    try {
      const blob = await fetchNoteFile(href);
      const link = document.createElement("a");
      link.href = blob;
      if (/\.pdf$/i.test(name)) link.target = "_blank"; else link.download = name;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch { setFailed(true); } finally { setBusy(false); }
  }
  return <button type="button" className={`nyn-attachment${failed ? " nyn-attachment-failed" : ""}`} onClick={open} disabled={busy} title={failed ? tr("notes.attachmentUnavailable") : name}>
    <AppIcon name={failed ? "alert" : "paperclip"} size={13}/><span>{children}</span>{!failed && <AppIcon name={/\.pdf$/i.test(name) ? "external" : "download"} size={12}/>}
  </button>;
}
