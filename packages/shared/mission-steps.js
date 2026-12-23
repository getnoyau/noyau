// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Steps of a mission board, the same for the server summary and the web list.
// Agents track a mission either as features (with proofs) or as board items: features win when there are any.
/** @typedef {{ id: string, title: string, status: string, proof?: Record<string, string>, note?: string }} MissionStep */
/** @typedef {{ done: number, total: number, updatedAt?: string | null, isDismissed?: boolean }} MissionProgress */

const HOUR_MS = 3600 * 1000;
export const MISSION_STALE_MS = 14 * 24 * HOUR_MS;
export const MISSION_DONE_VISIBLE_MS = HOUR_MS;

/**
 * @param {{ features?: any[], items?: any[] } | null | undefined} board
 * @returns {MissionStep[]}
 */
export function missionSteps(board) {
  const features = Array.isArray(board?.features) ? board.features : [];
  if (features.length) return features.map(({ id, title, status, proof, note }) => ({ id, title, status, proof: proof || {}, note: note || "" }));
  return (Array.isArray(board?.items) ? board.items : []).map(({ id, title, column }) => ({ id, title, status: column }));
}

/** @param {MissionProgress} mission */
const movedAt = (mission) => Date.parse(mission.updatedAt || "") || 0;
const CURRENT_ORDER = ["inProgress", "waiting", "blocked", "planned", "review"];

/** @param {MissionStep[]} steps */
export function summarizeSteps(steps) {
  const count = (/** @type {string[]} */ ...statuses) => steps.filter((step) => statuses.includes(step.status)).length;
  const current = CURRENT_ORDER.map((status) => steps.find((step) => step.status === status)).find(Boolean);
  return { done: count("done"), total: steps.length, blocked: count("blocked", "waiting"), current: current ? { title: current.title, status: current.status } : null };
}

/**
 * An agent is on a mission while steps remain and the board still moves; a finished one stays an hour, so the founder sees it end, or until it is closed.
 * @param {MissionProgress | null | undefined} mission
 */
export function isMissionShown(mission, now = Date.now()) {
  if (!mission?.total) return false;
  const isFinished = mission.done >= mission.total;
  if (isFinished && mission.isDismissed) return false;
  return now - movedAt(mission) < (isFinished ? MISSION_DONE_VISIBLE_MS : MISSION_STALE_MS);
}

/**
 * Unfinished missions first, then the board that moved last.
 * @template {MissionProgress} T
 * @param {T[]} missions
 * @returns {T | null}
 */
export function currentMission(missions, now = Date.now()) {
  return missions.filter((mission) => isMissionShown(mission, now))
    .sort((a, b) => Number(a.done === a.total) - Number(b.done === b.total) || movedAt(b) - movedAt(a))[0] || null;
}
