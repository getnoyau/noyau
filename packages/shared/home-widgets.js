// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Optional home widgets: weather (Open-Meteo), PC sensors (temperatures, fan) and Resources panel (CPU, RAM, GPU).
export const HOME_WIDGETS = ["weather", "sensors", "resources"];
const HOME_WIDGETS_OFF = Object.freeze({ weather: false, sensors: false, resources: false });
export const HOME_WIDGETS_ON = Object.freeze({ weather: true, sensors: true, resources: true });

// Choice of a profile. A new install starts with everything off; a profile predating this setting keeps what it saw (fallback = everything on).
/** @param {Readonly<Record<string, boolean>>} [fallback] */
export function cleanHomeWidgets(value, fallback = HOME_WIDGETS_OFF) {
  const base = value && typeof value === "object" ? value : {};
  return Object.fromEntries(HOME_WIDGETS.map((id) => [id, typeof base[id] === "boolean" ? base[id] : Boolean(fallback?.[id])]));
}

// Administrator permission for the whole instance: everything is allowed until they cut something.
export function cleanAllowedWidgets(value) {
  return cleanHomeWidgets(value, HOME_WIDGETS_ON);
}

export function effectiveHomeWidgets(mine, allowed) {
  const own = cleanHomeWidgets(mine), permitted = cleanAllowedWidgets(allowed);
  return Object.fromEntries(HOME_WIDGETS.map((id) => [id, own[id] && permitted[id]]));
}
