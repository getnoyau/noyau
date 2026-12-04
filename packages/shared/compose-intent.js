// SPDX-License-Identifier: AGPL-3.0-only
// What Enter does while the agent works: Noyau queue or steering (message read mid-task).
export const BUSY_MODES = ["steer", "queue"];

export function composeIntent({ working, mode, ctrl = false, shift = false, queued = 0 }) {
  if (ctrl && shift) return queued > 0 ? "steer-oldest" : "none";
  if (!working) return "send";
  const queueFirst = mode === "queue";
  return queueFirst !== ctrl ? "queue" : "send";
}
