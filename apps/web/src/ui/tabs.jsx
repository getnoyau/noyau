// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { moveFocus } from "./roving.js";
import "./primitives.css";

// Views of the same content. items: [{ value, label, count? }]; the caller renders the panel with id `${idPrefix}-${value}`.
export function Tabs({ items, value, onChange, label, idPrefix = "", className = "" }) {
  const selected = Math.max(0, items.findIndex((item) => item.value === value));
  return (
    <div role="tablist" aria-label={label} className={`nyp nyp-tabs ${className}`.trim()}>
      {items.map((item, index) => (
        <button key={item.value} type="button" role="tab" aria-selected={index === selected} tabIndex={index === selected ? 0 : -1}
          aria-controls={idPrefix ? `${idPrefix}-${item.value}` : undefined} className={index === selected ? "nyp-selected" : ""}
          onClick={() => onChange(item.value)} onKeyDown={(event) => moveFocus(event, items, index, onChange)}>
          {item.label}{item.count !== undefined && <span className="nyp-count">{item.count}</span>}
        </button>
      ))}
    </div>
  );
}
