// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

/** The agent's sandbox, as it was started: a setting changed since only applies at its next start. */
export function IsolatedBadge({ isolated }) {
  if (!isolated) return null;
  return <span className="isolated-badge" title={tr("agent.isolatedHint")}><AppIcon name="lock" size={11} /><span>{tr("agent.isolated")}</span></span>;
}
