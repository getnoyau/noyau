// SPDX-License-Identifier: AGPL-3.0-only
// Opens a project on one of its phone sections (Fichiers from Espace) even when the Projects view is not mounted yet.
export const PROJECT_SECTION_EVENT = "noyau:project-section";
let pending = null;

export function requestProjectSection(projectId, section) {
  pending = { projectId, section };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PROJECT_SECTION_EVENT, { detail: pending }));
}

export function peekProjectSection() {
  return pending;
}

export function takeProjectSection() {
  const value = pending;
  pending = null;
  return value;
}
