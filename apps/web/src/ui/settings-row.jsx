// SPDX-License-Identifier: AGPL-3.0-only
import React, { useId } from "react";
import "./primitives.css";

// A setting: label and one-line help on the left, control on the right; stacks when its card is narrow.
export function SettingsRow({ label, hint, children, className = "" }) {
  const id = useId();
  return (
    <div className={`nyp nyp-row ${className}`.trim()} role="group" aria-labelledby={`${id}-label`}>
      <div className="nyp-row-text">
        <strong id={`${id}-label`}>{label}</strong>
        {hint && <small>{hint}</small>}
      </div>
      <div className="nyp-row-control">{children}</div>
    </div>
  );
}
