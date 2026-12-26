// SPDX-License-Identifier: AGPL-3.0-only
// When the daily round runs, what the last one gave, and whether a person may start one now. Pure.
import { COMMENT_NETWORKS } from "../../../packages/shared/comment-networks.js";

const ALONE = new Set(["auto", "browserAuto"]);
// From the button to the agent's own "start": longer than this, the agent never came and another try is allowed.
export const ASKED_LIFE_MS = 10 * 60_000;

// networks: the view's rows (isOn, mode, ownAnswersOn, ownMode, setup).
export function roundState({ task, state, runStatus, networks, now }) {
  const open = state.rounds.find((round) => !round.endedAt) || null;
  const isStarting = !open && Boolean(state.roundAskedAt) && now - state.roundAskedAt < ASKED_LIFE_MS;
  const ready = networks.filter((network) => ["ready", "manual"].includes(network.setup.state));
  const leavesAlone = (network) => (network.isOn && ALONE.has(network.mode)) || (network.ownAnswersOn && ALONE.has(network.ownMode));
  const sendsAlone = ready.filter(leavesAlone).map((network) => network.id);
  const block = runStatus === "none" ? ["notStarted", "Start comments first."]
    : runStatus === "paused" ? ["paused", "Comments are paused: resume them first."]
    : open ? ["roundOpen", "A round is already in progress."]
    : isStarting ? ["starting", "A round is starting."]
    : !task ? ["noSchedule", "The daily round no longer exists in Automations: start comments again."]
    : !ready.length ? ["noneReady", "No network is ready: finish one below first."] : null;
  const last = state.rounds.filter((round) => round.endedAt).at(-1) || null;
  return {
    nextAt: runStatus === "active" && task?.enabled ? task.nextRunAt || null : null,
    isScheduleOff: Boolean(task && !task.enabled),
    // Its agent asks before each command: started by a clock, nobody is there to answer.
    asksPermission: task?.destination?.supervised === true,
    open: open ? { startedAt: open.startedAt, sessionId: open.agentId || null } : null,
    isStarting,
    last: last && { endedAt: last.endedAt, isInterrupted: Boolean(last.isInterrupted), found: last.found || 0, dropped: last.dropped || 0, proposed: last.proposed || 0, sent: last.sent || 0, refused: last.refused || 0 },
    lastError: task?.lastRun && ["error", "skipped"].includes(task.lastRun.status) && task.lastRun.at > (last?.endedAt || 0) ? { at: task.lastRun.at, message: task.lastRun.error || "" } : null,
    canStart: !block, code: block?.[0] || null, message: block?.[1] || "",
    sendsAlone, prepares: ready.filter((network) => !sendsAlone.includes(network.id)).map((network) => network.id),
    labels: Object.fromEntries(ready.map(({ id }) => [id, COMMENT_NETWORKS[id].label])),
  };
}
