// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const titleOf = (autonomous) => (autonomous.paused ? tr("autonomous.autonomousAgentPaused") : autonomous.mission ? tr("autonomous.autonomousAgentMissionRunning") : tr("common.autonomousAgent"));

export function AutonomousBadge({ autonomous, withLabel = false }) {
  if (!autonomous) return null;
  return <span className={`autonomous-badge${autonomous.paused ? " paused" : ""}${withLabel ? " labelled" : ""}`} title={titleOf(autonomous)} aria-label={titleOf(autonomous)} role="img">
    <AppIcon name="robot" size={withLabel ? 12 : 10}/>{withLabel && <span>{autonomous.paused ? tr("common.paused") : autonomous.mission ? tr("common.mission") : tr("common.autonomous")}</span>}
  </span>;
}
