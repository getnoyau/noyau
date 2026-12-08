// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Calm states read from the coloured dot alone; their word only reaches screen readers and tooltips.
export const CALM_STATES = ["working", "available", "idle", "done"];

// Generic labels the server, demo data or older builds give calm states (raw, before tr()).
const GENERIC_LABELS = ["", "working", "available", "idle", "done", "disponible", "travail", "travaille", "en cours"];
const GENERIC_KEYS = ["api.workingAgentState", "common.available", "common.working2", "cockpit.working", "cockpit.done"];
const norm = (text) => String(text || "").trim().toLowerCase();

function isGenericLabel(label) {
  const raw = norm(label);
  if (GENERIC_LABELS.includes(raw) || GENERIC_KEYS.some((key) => norm(key) === raw)) return true;
  const shown = norm(tr(label));
  return GENERIC_KEYS.some((key) => norm(tr(key)) === shown);
}

export function isCalmState(state) {
  return !state || CALM_STATES.includes(state);
}

// Raw label to show next to the dot, or "" when the dot already says it.
// Specific labels (compacting, subagents, mission cycle) still show: the dot cannot say those.
export function visibleStateLabel(state, label) {
  return isCalmState(state) && isGenericLabel(label) ? "" : label || "";
}
