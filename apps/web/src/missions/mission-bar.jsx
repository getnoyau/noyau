// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { tr } from "../i18n.js";
import { StepProgress } from "../ui/step-progress.jsx";

// "Mission X · 3/8", for a row's tooltip.
export const missionLabel = (mission) => (mission ? tr("missionStrip.tooltip", mission.title, mission.done, mission.total) : "");

// Hairline progress under an agent's name in a list; screen readers get the mission and its count.
export function MissionBar({ mission }) {
  if (!mission) return null;
  return <span className="nyms-line" data-testid="mission-bar"><span className="ny-sr-only">{missionLabel(mission)}</span><StepProgress done={mission.done} total={mission.total} /></span>;
}
