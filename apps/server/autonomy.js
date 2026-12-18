// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Pure settings of an autonomous agent, no dependencies: tmux.js reads them on every launch.
export const AUTONOMY_LEVELS = ["eco", "normal", "max"];
export const AUTONOMY_ASSISTANTS = ["claude", "codex"];
const CLAUDE_MODELS = { eco: "haiku", normal: "sonnet", max: "opus" };
const CODEX_EFFORT = { eco: "low", normal: "medium", max: "high" };
const UNIT_NAME = /^[\w@.\\-]+\.(service|timer)$/;
const CHECK_MIN_MINUTES = 15;
const CHECK_MAX_MINUTES = 7 * 24 * 60;
const MISSION_MAX_CHARS = 4000;
// Cautious choices, not measurements: the founder changes them in the form.
export const MISSION_DEFAULTS = { cadenceHours: 24, budgetPercent: 5, minCadenceHours: 1, maxCadenceHours: 720 };
const HOUR_MS = 3_600_000;

export function validLevel(value) {
  return AUTONOMY_LEVELS.includes(value) ? value : "normal";
}

export function validCheckMinutes(value) {
  const minutes = Math.round(Number(value));
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  return Math.min(CHECK_MAX_MINUTES, Math.max(CHECK_MIN_MINUTES, minutes));
}

export function validWatch(watch) {
  const list = (value) => (Array.isArray(value) ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))] : []);
  return {
    projectIds: list(watch?.projectIds).slice(0, 30),
    units: list(watch?.units).filter((unit) => UNIT_NAME.test(unit)).slice(0, 50),
  };
}

export function validCadence(value) {
  const hours = Math.round(Number(value));
  if (!Number.isFinite(hours) || hours <= 0) return MISSION_DEFAULTS.cadenceHours;
  return Math.min(MISSION_DEFAULTS.maxCadenceHours, Math.max(MISSION_DEFAULTS.minCadenceHours, hours));
}

// One cap per AI, never absent: without it the cap would not protect anything.
export function validBudget(value, previous = {}) {
  const read = (provider) => {
    // To the tenth: 1 % of a weekly limit already represents millions of tokens.
    const percent = Math.round(Number(value?.[provider] ?? previous?.[provider] ?? MISSION_DEFAULTS.budgetPercent) * 10) / 10;
    return Number.isFinite(percent) ? Math.min(100, Math.max(0.1, percent)) : MISSION_DEFAULTS.budgetPercent;
  };
  return Object.fromEntries(AUTONOMY_ASSISTANTS.map((provider) => [provider, read(provider)]));
}

export const missionActive = (autonomy) => Boolean(autonomy?.mission?.text);
// "review": the project manager's reviews (project-manager.js); "mission": work the founder described.
export const missionKind = (autonomy) => (autonomy?.mission?.kind === "review" ? "review" : "mission");

// A review runs in a context of its own: the usual conversation is parked meanwhile, and its findings are handed to it after.
export const reviewInProgress = (autonomy) => Boolean(autonomy?.parked || autonomy?.handoff);
// True when cycles replace this agent's conversation, so nothing else has to trim it. A review gives it back.
export const cyclesOwnContext = (autonomy) => Boolean(autonomy?.enabled) && missionActive(autonomy) && (missionKind(autonomy) === "mission" || reviewInProgress(autonomy));
// Level the next launch runs at; null leaves the agent its own model and effort. A review's level never outlives the review.
export function launchLevel(autonomy) {
  if (missionKind(autonomy) !== "review") return autonomy?.enabled ? validLevel(autonomy.level) : null;
  if (autonomy.parked) return validLevel(autonomy.mission.level);
  return autonomy.enabled && autonomy.shelved?.enabled ? validLevel(autonomy.level) : null;
}
// Recorded after a launch, so a later level change knows whether a restart is needed.
export const recordedLevel = (autonomy) => (missionKind(autonomy) === "review" ? launchLevel(autonomy) : autonomy?.level ?? null);
// The level the agent's settings show and change: the cycles', which for a manager means its reviews'.
export const cycleLevel = (autonomy) => validLevel(missionKind(autonomy) === "review" ? autonomy.mission.level : autonomy?.level);

// firstCycleAt: a creation starts right away, an activation on an existing agent waits for the due time.
/** @param {{ text?: string, cadenceHours?: number, budget?: any, watchIncidents?: boolean }} [input] */
export function newMission({ text = "", cadenceHours, budget, watchIncidents } = {}, previous = null, { now = Date.now(), firstCycleAt = null } = {}) {
  const cadence = validCadence(cadenceHours ?? previous?.cadenceHours);
  return {
    cycleCount: 0,
    cycles: [],
    pendingDecisions: [],
    lastCycleAt: null,
    boardId: null,
    ...previous,
    text: String(text || "").trim().slice(0, MISSION_MAX_CHARS),
    cadenceHours: cadence,
    budget: validBudget(budget, previous?.budget),
    watchIncidents: watchIncidents === undefined ? Boolean(previous?.watchIncidents) : Boolean(watchIncidents),
    nextCycleAt: new Date(firstCycleAt ?? now + cadence * HOUR_MS).toISOString(),
    requestedAt: null,
    current: null,
    budgetState: null,
  };
}

// Due time recomputed from the last cycle; once past, it means now: never a burst of catch-up.
export function nextCycleAfter(mission, cadenceHours, now = Date.now()) {
  const last = Date.parse(mission.lastCycleAt || "");
  return new Date(Number.isFinite(last) ? Math.max(now, last + cadenceHours * HOUR_MS) : now + cadenceHours * HOUR_MS).toISOString();
}

/** @param {{ level?: string, checkMinutes?: number, watch?: any, mission?: any }} [input] */
export function newAutonomy({ level, checkMinutes, watch, mission } = {}, now = Date.now(), { firstCycleAt = null } = {}) {
  const chosen = validLevel(level);
  return {
    ...(mission?.text?.trim() ? { mission: newMission(mission, null, { now, firstCycleAt }) } : {}),
    enabled: true,
    paused: false,
    level: chosen,
    appliedLevel: chosen,
    checkMinutes: validCheckMinutes(checkMinutes),
    watch: validWatch(watch),
    enabledAt: new Date(now).toISOString(),
    pausedAt: null,
    pausedMs: 0,
    lastWakeAt: null,
    wakesThisHour: 0,
    wakeHourAt: null,
    restartsThisHour: 0,
    restartHourAt: null,
    keepAliveExhausted: false,
    incidents: {},
    held: null,
    sources: { claude: [], codex: [] },
  };
}

// What the level enforces at launch. Nothing for another assistant: Antigravity has no known equivalent.
export function levelLaunch(assistant, autonomy) {
  if (!autonomy?.enabled) return { model: null, args: [] };
  const level = validLevel(autonomy.level);
  if (assistant === "claude") return { model: CLAUDE_MODELS[level], args: [] };
  if (assistant === "codex") return { model: null, args: ["-c", `model_reasoning_effort=${CODEX_EFFORT[level]}`] };
  return { model: null, args: [] };
}

// Groups measured turns by likely cost: model on the Claude side, effort on the Codex side.
export function levelTurnKey(assistant, level) {
  const chosen = validLevel(level);
  return assistant === "claude" ? CLAUDE_MODELS[chosen] : CODEX_EFFORT[chosen];
}

// Label only: the state stays the agent's own, which the message queue and cycles depend on.
export function missionStatus(status, autonomy) {
  if (!status || !autonomy?.enabled || !missionActive(autonomy)) return status;
  if (autonomy.paused) return status.state === "available" ? { ...status, label: "Mission en pause" } : status;
  if (status.state === "working" && autonomy.mission.running) return { ...status, label: "Mission cycle running" };
  if (status.state !== "available") return status;
  return { ...status, label: autonomy.mission.budgetState?.status === "capped" ? "Mission budget cap reached" : "On a mission, between cycles" };
}
