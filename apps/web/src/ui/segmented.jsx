// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { moveFocus } from "./roving.js";
import "./primitives.css";

// One of 2-4 exclusive options; a value is always selected and shown. options: [{ value, label }].
export function Segmented({ options, value, onChange, label, size = "md", className = "" }) {
  const selected = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <div role="radiogroup" aria-label={label} className={`nyp nyp-segmented nyp-${size} ${className}`.trim()}>
      {options.map((option, index) => (
        <button key={option.value} type="button" role="radio" aria-checked={index === selected} tabIndex={index === selected ? 0 : -1}
          className={index === selected ? "nyp-selected" : ""} onClick={() => onChange(option.value)}
          onKeyDown={(event) => moveFocus(event, options, index, onChange)}>{option.label}</button>
      ))}
    </div>
  );
}
