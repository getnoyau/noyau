// SPDX-License-Identifier: AGPL-3.0-only
// What the server's autonomy view holds for an agent that manages a project, before its first review.
const WEEKLY_CAP = 5;
const DAY_MS = 86_400_000;

export function demoManagerAutonomy(state, sessionId, now) {
  const manager = state.projects.find((project) => project.manager?.sessionId === sessionId)?.manager;
  if (!manager) return null;
  const { assistant } = state.sessions.find((session) => session.id === sessionId);
  const resetsAt = new Date(now + 3 * DAY_MS).toISOString();
  return {
    enabled: true, paused: manager.isPaused, level: manager.level, levelPending: false, assistant, allowedLevels: ["eco", "normal", "max"], held: null, keepAliveExhausted: false, lastError: null,
    mission: {
      kind: "review", cadenceHours: manager.cadenceHours, nextCycleAt: manager.nextReviewAt, lastCycleAt: null, cycleCount: 0, running: manager.isRunning, requested: false, held: null,
      budgetState: { status: "ok" }, budgets: { [assistant]: { cap: WEEKLY_CAP, status: "ok", percent: 0, resetsAt } }, watchIncidents: false, pendingDecisions: 0, cycles: [], forecast: { status: "pending" },
    },
  };
}
