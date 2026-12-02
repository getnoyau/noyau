// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";

export function SettingSwitch({ checked, onChange, label, disabled = false }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`ny-switch${checked ? " on" : ""}`} onClick={() => onChange(!checked)}><span aria-hidden="true" /></button>;
}
