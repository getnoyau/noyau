// SPDX-License-Identifier: AGPL-3.0-only
// Widgets facultatifs de l'accueil : météo (Open-Meteo), capteurs du PC (températures, ventilateur) et panneau Ressources (CPU, RAM, GPU).
export const HOME_WIDGETS = ["weather", "sensors", "resources"];
export const HOME_WIDGETS_OFF = Object.freeze({ weather: false, sensors: false, resources: false });
export const HOME_WIDGETS_ON = Object.freeze({ weather: true, sensors: true, resources: true });

// Choix d'un profil. Une nouvelle installation part de tout éteint ; un profil d'avant ce réglage garde ce qu'il voyait (fallback = tout allumé).
export function cleanHomeWidgets(value, fallback = HOME_WIDGETS_OFF) {
  const base = value && typeof value === "object" ? value : {};
  return Object.fromEntries(HOME_WIDGETS.map((id) => [id, typeof base[id] === "boolean" ? base[id] : Boolean(fallback?.[id])]));
}

// Autorisation de l'administrateur pour toute l'instance : tout est permis tant qu'il n'a rien coupé.
export function cleanAllowedWidgets(value) {
  return cleanHomeWidgets(value, HOME_WIDGETS_ON);
}

export function effectiveHomeWidgets(mine, allowed) {
  const own = cleanHomeWidgets(mine), permitted = cleanAllowedWidgets(allowed);
  return Object.fromEntries(HOME_WIDGETS.map((id) => [id, own[id] && permitted[id]]));
}
