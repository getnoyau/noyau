// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Figures an agent tracks for a project: when one counts as no longer followed.
const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

// Figures published before Noyau dated them have no updatedAt: nobody has confirmed them since.
/** @param {{ updatedAt?: string | null }} figure */
export function isStaleFigure({ updatedAt }, now = Date.now()) {
  return !updatedAt || now - Date.parse(updatedAt) > STALE_AFTER_MS;
}
