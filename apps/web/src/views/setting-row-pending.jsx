// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "../app-icon.jsx";

// Shown until an instance setting answers, then on failure: keeps the row in place instead of popping it in later.
export function SettingRowPending({ icon, title, error }) {
  return <article aria-busy={!error}><span className="setting-symbol"><AppIcon name={icon}/></span><div><strong>{title}</strong>{error ? <small className="error-text" role="alert">{error}</small> : <span className="setting-wait text" aria-hidden="true" />}</div>{!error && <span className="setting-wait switch" aria-hidden="true" />}</article>;
}
