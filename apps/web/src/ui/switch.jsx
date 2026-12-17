// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import "./primitives.css";

// On / off. label is the accessible name; the visible label sits next to it (SettingsRow).
export function Switch({ checked, onChange, label, disabled = false, className = "", ...rest }) {
  return (
    <button type="button" role="switch" aria-checked={Boolean(checked)} aria-label={label} disabled={disabled}
      className={`nyp nyp-switch${checked ? " nyp-on" : ""} ${className}`.trim()} onClick={() => onChange?.(!checked)} {...rest}>
      <span className="nyp-switch-thumb" />
    </button>
  );
}
