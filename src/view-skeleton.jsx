// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./admin/admin-skeleton.css";
import "./view-skeleton.css";
import { tr } from "./i18n.js";

// Placeholder shaped like the view being downloaded, so the layout does not jump when its chunk arrives.
const Bar = ({ w, h }) => <span className="nysk-bar" style={{ width: w, height: h }} />;
const range = (count) => Array.from({ length: count }, (_, index) => index);

export function ViewSkeleton({ kind = "list" }) {
  let body;
  if (kind === "board") body = <><div className="vsk-toolbar"><Bar w="180px" h={32} /><Bar w="96px" h={32} /></div><div className="vsk-board">{range(3).map((column) => <div className="vsk-column" key={column}><Bar w="40%" h={12} />{range(column === 0 ? 4 : 3 - column).map((card) => <div className="nysk-card" key={card}><Bar w="72%" h={12} /><Bar w="48%" h={10} /></div>)}</div>)}</div></>;
  else if (kind === "settings") body = <div className="nysk-panel">{range(5).map((row) => <div className="nysk-row" key={row}><div className="nysk-text"><Bar w="32%" h={12} /><Bar w="58%" h={10} /></div><Bar w={row % 2 ? "44px" : "160px"} h={28} /></div>)}</div>;
  else body = <div className="nysk-panel">{range(6).map((row) => <div className="nysk-row" key={row}><span className="nysk-dot" /><div className="nysk-text"><Bar w="30%" h={12} /><Bar w="54%" h={10} /></div></div>)}</div>;
  return <div className={`page view-skeleton vsk-${kind}`} role="status" aria-busy="true" aria-label={tr("Chargement…")}>{body}</div>;
}

// A view from src/views/ that downloads on first render; `kind` picks its skeleton, null shows nothing (modals).
export function lazyView(load, name, kind = "list") {
  const Lazy = React.lazy(() => load().then((module) => ({ default: module[name] })));
  function LazyView(props) {
    return <React.Suspense fallback={kind ? <ViewSkeleton kind={kind} /> : null}><Lazy {...props} /></React.Suspense>;
  }
  LazyView.displayName = name;
  return LazyView;
}
