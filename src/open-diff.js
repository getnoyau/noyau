// SPDX-License-Identifier: AGPL-3.0-only
// Ouvre le panneau Git (lot D) sur un fichier ou un onglet ; sans panneau à l'écoute, l'événement reste sans effet.
export function openDiff(sessionId, { path, tab = "changes", pr } = {}) {
  if (typeof window === "undefined" || !sessionId) return;
  window.dispatchEvent(new CustomEvent("noyau:open-diff", { detail: { sessionId, tab, ...(path ? { path } : {}), ...(pr ? { pr } : {}) } }));
}
