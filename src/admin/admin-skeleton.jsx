// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./admin-skeleton.css";
import { tr } from "../i18n.js";

// Squelettes aux dimensions du contenu attendu : la page ne saute pas quand les données arrivent.
const Bar = ({ w, h }) => <span className="nysk-bar" style={{ width: w, height: h }} />;
const Row = ({ control = "180px" }) => <div className="nysk-row"><div className="nysk-text"><Bar w="32%" h={12} /><Bar w="58%" h={10} /></div>{control && <Bar w={control} h={32} />}</div>;

export function AdminSkeleton({ kind = "panel", count = 3, className = "" }) {
  const items = Array.from({ length: count }, (_, index) => index);
  let body;
  if (kind === "rows") body = items.map((index) => <Row key={index} control={index === count - 1 ? "44px" : "180px"} />);
  else if (kind === "list") body = items.map((index) => <div className="nysk-row" key={index}><span className="nysk-dot" /><div className="nysk-text"><Bar w="26%" h={12} /><Bar w="48%" h={10} /></div><Bar w="64px" h={22} /></div>);
  else if (kind === "cards") body = <div className="nysk-cards">{items.map((index) => <div className="nysk-card" key={index}><Bar w="58%" h={13} /><Bar w="92%" h={10} /><Bar w="74%" h={10} /></div>)}</div>;
  else if (kind === "tiles") body = <div className="nysk-tiles">{items.map((index) => <div className="nysk-card nysk-tile" key={index}><Bar w="40%" h={10} /><Bar w="52%" h={22} /><Bar w="70%" h={10} /></div>)}</div>;
  else if (kind === "line") body = <Bar w="60%" h={10} />;
  else body = <><div className="nysk-head"><Bar w="28%" h={14} /><Bar w="52%" h={10} /></div>{items.map((index) => <Row key={index} />)}</>;
  return <div className={`nysk nysk-${kind} ${className}`.trim()} role="status" aria-busy="true" aria-label={tr("Chargement…")}>
    {body}
  </div>;
}
