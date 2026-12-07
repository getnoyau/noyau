// SPDX-License-Identifier: AGPL-3.0-only
// Opens the Git panel (batch D) on a file or tab; with no panel listening, the event has no effect.
export function openDiff(sessionId, { path, tab = "changes", pr } = {}) {
  if (typeof window === "undefined" || !sessionId) return;
  window.dispatchEvent(new CustomEvent("noyau:open-diff", { detail: { sessionId, tab, ...(path ? { path } : {}), ...(pr ? { pr } : {}) } }));
}
