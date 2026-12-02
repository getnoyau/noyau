// SPDX-License-Identifier: AGPL-3.0-only
// Réglages purs d'un agent autonome, sans dépendance: tmux.js les lit à chaque lancement.
export const AUTONOMY_LEVELS = ["eco", "normal", "max"];
export const AUTONOMY_ASSISTANTS = ["claude", "codex"];
const CLAUDE_MODELS = { eco: "haiku", normal: "sonnet", max: "opus" };
const CODEX_EFFORT = { eco: "low", normal: "medium", max: "high" };
const UNIT_NAME = /^[\w@.\\-]+\.(service|timer)$/;
const CHECK_MIN_MINUTES = 15;
const CHECK_MAX_MINUTES = 7 * 24 * 60;
const MISSION_MAX_CHARS = 4000;
// Choix de prudence, pas des mesures: le fondateur les change dans le formulaire.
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

// Un plafond par IA, jamais absent: sans lui le plafond ne protégerait pas.
export function validBudget(value, previous = {}) {
  const read = (provider) => {
    // Au dixième: 1 % d'une limite hebdo représente déjà des millions de tokens.
    const percent = Math.round(Number(value?.[provider] ?? previous?.[provider] ?? MISSION_DEFAULTS.budgetPercent) * 10) / 10;
    return Number.isFinite(percent) ? Math.min(100, Math.max(0.1, percent)) : MISSION_DEFAULTS.budgetPercent;
  };
  return Object.fromEntries(AUTONOMY_ASSISTANTS.map((provider) => [provider, read(provider)]));
}

export const missionActive = (autonomy) => Boolean(autonomy?.mission?.text);

// firstCycleAt: une création démarre tout de suite, une activation sur un agent existant attend l'échéance.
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

// Échéance recalculée depuis le dernier cycle; passée, elle vaut maintenant: jamais de rattrapage en rafale.
export function nextCycleAfter(mission, cadenceHours, now = Date.now()) {
  const last = Date.parse(mission.lastCycleAt || "");
  return new Date(Number.isFinite(last) ? Math.max(now, last + cadenceHours * HOUR_MS) : now + cadenceHours * HOUR_MS).toISOString();
}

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

// Ce que le niveau impose au lancement. Rien pour un autre assistant: Antigravity n'a pas d'équivalent connu.
export function levelLaunch(assistant, autonomy) {
  if (!autonomy?.enabled) return { model: null, args: [] };
  const level = validLevel(autonomy.level);
  if (assistant === "claude") return { model: CLAUDE_MODELS[level], args: [] };
  if (assistant === "codex") return { model: null, args: ["-c", `model_reasoning_effort=${CODEX_EFFORT[level]}`] };
  return { model: null, args: [] };
}

// Regroupe les tours mesurés par coût probable: modèle côté Claude, effort côté Codex.
export function levelTurnKey(assistant, level) {
  const chosen = validLevel(level);
  return assistant === "claude" ? CLAUDE_MODELS[chosen] : CODEX_EFFORT[chosen];
}

// Libellé seul : l'état reste celui de l'agent, dont dépendent la file de messages et les cycles.
export function missionStatus(status, autonomy) {
  if (!status || !autonomy?.enabled || !missionActive(autonomy)) return status;
  if (autonomy.paused) return status.state === "available" ? { ...status, label: "Mission en pause" } : status;
  if (status.state === "working" && autonomy.mission.running) return { ...status, label: "Cycle de mission en cours" };
  if (status.state !== "available") return status;
  return { ...status, label: autonomy.mission.budgetState?.status === "capped" ? "Plafond de mission atteint" : "En mission, entre deux cycles" };
}
