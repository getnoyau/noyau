// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./skeleton.css";
import { tr } from "../i18n.js";

// Placeholders shaped like the content they stand for: nothing moves when the data arrives.
export const SkeletonBar = ({ w, h, className = "" }) => <span className={`nysk-bar ${className}`.trim()} style={{ width: w, height: h }} />;
const Row = ({ control = "180px" }) => <div className="nysk-row"><div className="nysk-text"><SkeletonBar w="32%" h={12} /><SkeletonBar w="58%" h={10} /></div>{control && <SkeletonBar w={control} h={32} />}</div>;
const range = (count) => Array.from({ length: count }, (_, index) => index);
const NAME_WIDTHS = ["56%", "38%", "66%", "47%", "61%", "42%"];

const BODIES = {
  rows: (count) => range(count).map((index) => <Row key={index} control={index === count - 1 ? "44px" : "180px"} />),
  list: (count) => range(count).map((index) => <div className="nysk-row" key={index}><span className="nysk-dot" /><div className="nysk-text"><SkeletonBar w="26%" h={12} /><SkeletonBar w="48%" h={10} /></div><SkeletonBar w="64px" h={22} /></div>),
  cards: (count) => <div className="nysk-cards">{range(count).map((index) => <div className="nysk-card" key={index}><SkeletonBar w="58%" h={13} /><SkeletonBar w="92%" h={10} /><SkeletonBar w="74%" h={10} /></div>)}</div>,
  tiles: (count) => <div className="nysk-tiles">{range(count).map((index) => <div className="nysk-card nysk-tile" key={index}><SkeletonBar w="40%" h={10} /><SkeletonBar w="52%" h={22} /><SkeletonBar w="70%" h={10} /></div>)}</div>,
  // A file row: thumbnail, name over its meta, size on the right.
  files: (count) => range(count).map((index) => <div className="nysk-file" key={index}><SkeletonBar w="28px" h={28} className="nysk-thumb" /><div className="nysk-text"><SkeletonBar w={NAME_WIDTHS[index % NAME_WIDTHS.length]} h={12} /><SkeletonBar w="30%" h={10} /></div><SkeletonBar w="44px" h={10} /></div>),
  // A side navigation: icon and label per row.
  nav: (count) => range(count).map((index) => <div className="nysk-nav-row" key={index}><SkeletonBar w="15px" h={15} /><SkeletonBar w={NAME_WIDTHS[index % NAME_WIDTHS.length]} h={10} /></div>),
  line: () => <SkeletonBar w="60%" h={10} />,
  panel: (count) => <><div className="nysk-head"><SkeletonBar w="28%" h={14} /><SkeletonBar w="52%" h={10} /></div>{range(count).map((index) => <Row key={index} />)}</>,
};

// kind: panel | rows | list | cards | tiles | files | nav | line. `label` names what loads, for screen readers.
export function Skeleton({ kind = "panel", count = 3, className = "", label }) {
  const body = (BODIES[kind] || BODIES.panel)(count);
  return <div className={`nysk nysk-${kind} ${className}`.trim()} role="status" aria-busy="true" aria-label={label || tr("common.loading")}>
    {body}
  </div>;
}
