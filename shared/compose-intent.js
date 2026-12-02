// SPDX-License-Identifier: AGPL-3.0-only
// Que fait Entrée pendant que l'agent travaille : file d'attente Noyau ou pilotage (message lu en cours de tâche).
export const BUSY_MODES = ["steer", "queue"];

export function composeIntent({ working, mode, ctrl = false, shift = false, queued = 0 }) {
  if (ctrl && shift) return queued > 0 ? "steer-oldest" : "none";
  if (!working) return "send";
  const queueFirst = mode === "queue";
  return queueFirst !== ctrl ? "queue" : "send";
}
