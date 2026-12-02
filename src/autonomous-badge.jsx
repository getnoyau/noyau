// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const titleOf = (autonomous) => (autonomous.paused ? tr("Agent autonome en pause") : autonomous.mission ? tr("Agent autonome : mission en cours") : tr("Agent autonome"));

export function AutonomousBadge({ autonomous, withLabel = false }) {
  if (!autonomous) return null;
  return <span className={`autonomous-badge${autonomous.paused ? " paused" : ""}${withLabel ? " labelled" : ""}`} title={titleOf(autonomous)} aria-label={titleOf(autonomous)} role="img">
    <AppIcon name="robot" size={withLabel ? 12 : 10}/>{withLabel && <span>{autonomous.paused ? tr("En pause") : autonomous.mission ? tr("Mission") : tr("Autonome")}</span>}
  </span>;
}
