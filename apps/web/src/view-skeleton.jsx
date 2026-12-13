// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { SkeletonBar as Bar } from "./ui/skeleton.jsx";
import "./view-skeleton.css";
import { tr } from "./i18n.js";
import { AppIcon } from "./app-icon.jsx";
import { lazyComponent } from "./lazy-component.jsx";
import { reloadForStaleChunk } from "./stale-chunk.js";

export { reloadForStaleChunk };

// Placeholder shaped like the view being downloaded, so the layout does not jump when its chunk arrives.
const range = (count) => Array.from({ length: count }, (_, index) => index);

export function ViewSkeleton({ kind = "list" }) {
  let body;
  if (kind === "board") body = <><div className="vsk-toolbar"><Bar w="180px" h={32} /><Bar w="96px" h={32} /></div><div className="vsk-board">{range(3).map((column) => <div className="vsk-column" key={column}><Bar w="40%" h={12} />{range(column === 0 ? 4 : 3 - column).map((card) => <div className="nysk-card" key={card}><Bar w="72%" h={12} /><Bar w="48%" h={10} /></div>)}</div>)}</div></>;
  else if (kind === "settings") body = <div className="nysk-panel">{range(5).map((row) => <div className="nysk-row" key={row}><div className="nysk-text"><Bar w="32%" h={12} /><Bar w="58%" h={10} /></div><Bar w={row % 2 ? "44px" : "160px"} h={28} /></div>)}</div>;
  else body = <div className="nysk-panel">{range(6).map((row) => <div className="nysk-row" key={row}><span className="nysk-dot" /><div className="nysk-text"><Bar w="30%" h={12} /><Bar w="54%" h={10} /></div></div>)}</div>;
  return <div className={`page view-skeleton vsk-${kind}`} role="status" aria-busy="true" aria-label={tr("common.loading")}>{body}</div>;
}

// A view from apps/web/src/views/ that downloads on first render; `kind` picks its skeleton, null shows nothing (modals).
export const lazyView = (load, name, kind = "list") => lazyComponent(load, name, kind ? <ViewSkeleton kind={kind} /> : null);

// Centered fallback when a view's code could not be downloaded (network down, Noyau updated meanwhile).
export function ViewLoadError({ title, onRetry }) {
  return <div className="view-load-error" role="alert">
    <span className="view-load-error-icon"><AppIcon name="refresh" size={22} /></span>
    <b>{title || tr("view.viewCouldNotLoad")}</b>
    <p>{tr("view.connectionMayHaveDroppedNoyau")}</p>
    <div className="view-load-error-actions">
      {onRetry && <button type="button" className="ghost" onClick={onRetry}>{tr("common.retry")}</button>}
      <button type="button" className="primary" onClick={() => globalThis.location?.reload()}>{tr("view.reloadPage")}</button>
    </div>
  </div>;
}
