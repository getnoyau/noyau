// SPDX-License-Identifier: AGPL-3.0-only
import { cachedProjectImage, readProjectThumb } from "../project-image-cache.js";
import { useEffect, useState } from "react";
import { AutonomousBadge } from "../autonomous-badge.jsx";
import { AppIcon } from "../app-icon.jsx";
import { EngineLogo, hasEngineLogo } from "../engine-logo.jsx";
import { isNative } from "../native-mobile.js";
import { assistantMeta } from "./engines.js";
import { profileCacheKey } from "./profile.js";

const projectImageCache = new Map();

export function preloadProjectImage(src) {
  if (!isNative || !src || typeof src !== "string" || !src.startsWith("/api/")) return;
  if (projectImageCache.has(src)) return;
  cachedProjectImage(src, profileCacheKey("images"))
    .then((blob) => {
      if (!projectImageCache.has(src)) {
        projectImageCache.set(src, URL.createObjectURL(blob));
      }
    })
    .catch(() => {});
}

export function useProjectImage(src) {
  const local = typeof src === "string" && src.startsWith("/api/");
  const cached = projectImageCache.get(src);
  // Thumbnail kept locally: the logo shows on first render, without waiting for the async cache or the network.
  const [resolved, setResolved] = useState(() => cached || (local ? readProjectThumb(src) || "" : src));
  useEffect(() => {
    if (!local) { setResolved(src); return; }
    if (projectImageCache.has(src)) {
      setResolved(projectImageCache.get(src));
      return;
    }
    setResolved(readProjectThumb(src) || "");
    let disposed = false;
    cachedProjectImage(src, profileCacheKey("images"))
      .then((blob) => {
        if (disposed) return;
        let objectUrl = projectImageCache.get(src);
        if (!objectUrl) {
          objectUrl = URL.createObjectURL(blob);
          projectImageCache.set(src, objectUrl);
        }
        setResolved(objectUrl);
      })
      .catch((error) => { if (!disposed && error?.code === "no-image") setResolved(""); });
    // A logo that changed or was removed on the server replaces the cached one without a reload.
    const changed = (event) => {
      if (disposed || event.detail?.src !== src) return;
      const previous = projectImageCache.get(src);
      // Every icon of this logo hears the event: they share one object URL.
      const next = event.detail.url ??= event.detail.blob ? URL.createObjectURL(event.detail.blob) : "";
      if (next) projectImageCache.set(src, next); else projectImageCache.delete(src);
      if (previous && previous !== next) setTimeout(() => URL.revokeObjectURL(previous), 1000);
      setResolved(next);
    };
    window.addEventListener("noyau:project-image", changed);
    return () => { disposed = true; window.removeEventListener("noyau:project-image", changed); };
  }, [src, local]);
  return projectImageCache.get(src) ?? resolved;
}

export function ProjectImage({ src, ...props }) {
  const image = useProjectImage(src);
  return image ? <img src={image} {...props} /> : null;
}

// decoding="sync": a small logo is painted with its row, WebKit's async decode would leave the square empty for a frame.
export function AgentIcon({ assistant, small = false, logoUrl = null, autonomous = null }) {
  const meta = assistantMeta[assistant] || assistantMeta.shell;
  const image = useProjectImage(logoUrl); const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  const icon = image && !failed
    ? <span className={`agent-icon project-logo ${small ? "small" : ""}`}><img src={image} alt="" decoding="sync" onError={() => setFailed(true)} /></span>
    : hasEngineLogo(assistant)
      ? <span className={`agent-icon engine-brand ${meta.color} ${small ? "small" : ""}`}><EngineLogo id={assistant} size={small ? 16 : 22} /></span>
      : <span className={`agent-icon ${meta.color} ${small ? "small" : ""}`}>{meta.glyph}</span>;
  if (!autonomous) return icon;
  return <span className={`agent-icon-autonomous${autonomous.isManager ? " manager" : ""}${autonomous.paused ? " paused" : ""}`}>{icon}<AutonomousBadge autonomous={autonomous}/></span>;
}

export function ProjectIcon({ project, small = false }) {
  const image = useProjectImage(project?.logoUrl); const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image]);
  if (image && !failed) return <span className={`agent-icon project-logo ${small ? "small" : ""}`}><img src={image} alt="" decoding="sync" onError={() => setFailed(true)} /></span>;
  return <span className={`agent-icon violet ${small ? "small" : ""}`}>{project ? (String(project.name || "").trim()[0] || "P").toUpperCase() : <AppIcon name="folder" size={16} />}</span>;
}
