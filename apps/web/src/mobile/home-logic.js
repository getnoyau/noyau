// SPDX-License-Identifier: AGPL-3.0-only
// Phone home (mockups 01/02): which agents show, the one-line status and the launch request built from the composer.
import { ATTENTION_STATES as ATTENTION, sessionState } from "../shell/relative-time.js";

const stateOf = (session) => session?.agentStatus?.blocked ? "waiting" : sessionState(session);
const timeOf = (session) => Math.max(...[session?.activityAt, session?.lastActivityAt, session?.updatedAt, session?.createdAt].map((value) => Date.parse(value || "") || 0));

export const HOME_ENGINE_KEY = "noyau:home-engine";
export const HOME_PROJECT_KEY = "noyau:home-project";
export const HOME_ENGINES = ["claude", "codex", "antigravity"];

export function homeCounts(sessions = []) {
  let working = 0;
  let waiting = 0;
  for (const session of sessions) {
    const state = stateOf(session);
    if (state === "working") working += 1;
    else if (ATTENTION.includes(state)) waiting += 1;
  }
  return { working, waiting };
}

// Agents needing an answer first, then those at work, newest first; with nothing active, the latest ones.
export function homeAgents(sessions = [], limit = 5) {
  const rank = (session) => (ATTENTION.includes(stateOf(session)) ? 0 : stateOf(session) === "working" ? 1 : 2);
  const usable = sessions.filter((session) => session && !session.archived && session.assistant !== "shell");
  const active = usable.filter((session) => rank(session) < 2);
  const list = (active.length ? active : usable).slice().sort((a, b) => rank(a) - rank(b) || timeOf(b) - timeOf(a));
  return { active: active.length > 0, items: list.slice(0, limit) };
}

export const homeState = stateOf;
export const homeTime = timeOf;

// Thread name from the request: first words, cut on a word boundary.
// Second line of a home card: the running tool, else the agent's description. Never the creation brief
// (« Créé par X : <prompt> », set when an agent spawns another): it repeats the initial instructions.
export function homeLine(session = {}, state = stateOf(session)) {
  if (state === "working" && session.agentStatus?.tool) return session.agentStatus.tool;
  const text = String(session.description || "").trim();
  return /^Créé par .+? : /.test(text) ? "" : text;
}

export function promptName(text, max = 48) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?-]+$/, "")}…`;
}

// Share of the tightest quota window already used for one engine, across its accounts; null without a reading.
export function engineUsed(quotaList = [], provider) {
  const remaining = quotaList.filter((row) => row?.provider === provider).flatMap((row) => row.windows || []).map((window) => window?.remainingPercent).filter(Number.isFinite);
  return remaining.length ? Math.round(Math.max(0, Math.min(100, 100 - Math.min(...remaining)))) : null;
}

export function pickStored(storage, key, allowed, fallback = "") {
  try {
    const value = storage?.getItem(key) || "";
    return allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function launchRequest({ prompt, engine, projectId }) {
  const text = String(prompt || "").trim();
  return { assistant: engine, name: promptName(text), prompt: text, projectId: projectId || null };
}
