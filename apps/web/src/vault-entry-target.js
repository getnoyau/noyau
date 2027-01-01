// SPDX-License-Identifier: AGPL-3.0-only
// Addresses that open a project on one of its tabs. The vault entry a notification asks to complete is kept in memory until the vault, once unlocked, opens it.
import { requestProjectSection } from "./mobile/project-section.js";

const EVENT = "noyau:vault-entry";
let wanted = null;

export const LINKED_TABS = ["vault", "browser"];

/** From an address: /?view=projects&project=<id>&tab=vault&entry=<id>, or tab=browser. Anything else opens nothing. */
export function openProjectTabFrom({ view, project, tab, entry }) {
  if (view !== "projects" || !LINKED_TABS.includes(tab) || !project) return false;
  wanted = entry && tab === "vault" ? { projectId: project, entryId: entry } : null;
  requestProjectSection(project, tab);
  if (wanted && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT));
  return true;
}

/** The entry to open among those of this project, once. */
export function takeVaultEntry(projectId, entries) {
  if (wanted?.projectId !== projectId || !entries.length) return null;
  const { entryId } = wanted;
  wanted = null;
  return entries.find((entry) => entry.id === entryId && !entry.isUnreadable) || null;
}

export function onVaultEntryAsked(listener) {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
