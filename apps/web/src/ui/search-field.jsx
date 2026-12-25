// SPDX-License-Identifier: AGPL-3.0-only
import React, { useImperativeHandle, useRef } from "react";
import { AppIcon } from "../app-icon.jsx";
import { tr } from "../i18n.js";
import { TextInput } from "./field.jsx";
import { IconButton } from "./icon-button.jsx";
import "./primitives.css";

// Filter-as-you-type field: onChange receives the text. Escape clears it, then a second Escape leaves the field.
export function SearchField({ value, onChange, label, placeholder = label, size = "md", className = "", inputRef = null }) {
  const input = useRef(null);
  useImperativeHandle(inputRef, () => input.current);
  const onKeyDown = (event) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault(); event.stopPropagation();
    if (value) onChange(""); else input.current?.blur();
  };
  return (
    <div className={`nyp nyp-search nyp-${size} ${className}`.trim()} role="search">
      <span className="nyp-search-icon" aria-hidden="true"><AppIcon name="search" size={15} /></span>
      <TextInput ref={input} type="search" size={size} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown}
        placeholder={placeholder} aria-label={label} autoComplete="off" spellCheck="false" enterKeyHint="search" />
      {value && <IconButton label={tr("common.clearSearch")} size="sm" className="nyp-search-clear" onClick={() => { onChange(""); input.current?.focus(); }}><AppIcon name="close" size={14} /></IconButton>}
    </div>
  );
}
