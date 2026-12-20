// SPDX-License-Identifier: AGPL-3.0-only
import "./autonomous-badge.css";
import React from "react";
import { AppIcon } from "./app-icon.jsx";
import { tr } from "./i18n.js";

const titleOf = ({ isManager, mission, paused }) => {
  if (isManager) return paused ? tr("manager.rolePaused") : tr("manager.role");
  return paused ? tr("autonomous.autonomousAgentPaused") : mission ? tr("autonomous.autonomousAgentMissionRunning") : tr("common.autonomousAgent");
};
const labelOf = ({ isManager, mission, paused }) => {
  if (isManager) return tr("manager.badge");
  return paused ? tr("common.paused") : mission ? tr("common.mission") : tr("common.autonomous");
};

// A project manager wears a neutral org chart, an agent on a mission the accent-coloured robot.
export function AutonomousBadge({ autonomous, withLabel = false }) {
  if (!autonomous) return null;
  const { isManager, paused } = autonomous;
  return <span className={`autonomous-badge${isManager ? " manager" : ""}${paused ? " paused" : ""}${withLabel ? " labelled" : ""}`} title={titleOf(autonomous)} aria-label={titleOf(autonomous)} role="img">
    <AppIcon name={isManager ? "manager" : "robot"} size={withLabel ? 12 : 10}/>{withLabel && <span>{labelOf(autonomous)}</span>}
  </span>;
}
