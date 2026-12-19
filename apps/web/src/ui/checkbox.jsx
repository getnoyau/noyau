// SPDX-License-Identifier: AGPL-3.0-only
import React, { useEffect, useRef } from "react";
import "./primitives.css";

// Row or "select all" checkbox: label is the accessible name, mixed shows a dash when only some rows are selected.
export function Checkbox({ label, checked, mixed = false, className = "", ...rest }) {
  const input = useRef(null);
  useEffect(() => { input.current.indeterminate = mixed && !checked; }, [mixed, checked]);
  return (
    <label className={`nyp nyp-check ${className}`.trim()}>
      <input ref={input} type="checkbox" checked={checked} aria-label={label} {...rest} />
    </label>
  );
}
