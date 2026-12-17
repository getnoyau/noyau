// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import "./primitives.css";

// Tag, filter or removable value. onClick makes it a toggle (selected); onRemove adds a remove button.
export function Chip({ children, tone = "neutral", selected = false, onClick, onRemove, removeLabel, className = "" }) {
  const classes = `nyp nyp-chip nyp-tone-${tone}${selected ? " nyp-selected" : ""} ${className}`.trim();
  const remove = onRemove && <button type="button" className="nyp-chip-remove" aria-label={removeLabel || tr("common.remove")} title={removeLabel || tr("common.remove")} onClick={onRemove}><AppIcon name="close" size={12} /></button>;
  if (onClick) return <span className={classes}><button type="button" className="nyp-chip-toggle" aria-pressed={selected} onClick={onClick}>{children}</button>{remove}</span>;
  return <span className={classes}><span className="nyp-chip-text">{children}</span>{remove}</span>;
}
