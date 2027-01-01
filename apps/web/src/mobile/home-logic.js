// SPDX-License-Identifier: AGPL-3.0-only
// Phone home (mockups 01/02): which agents show, the one-line status and the launch request built from the composer.
import { ATTENTION_STATES as ATTENTION, sessionState } from "../shell/relative-time.js";
import { workedTime } from "../../../../packages/shared/thread-lanes.js";

const stateOf = (session) => session?.agentStatus?.blocked ? "waiting" : sessionState(session);
const timeOf = (session) => Math.max(workedTime(session), ...[session?.lastActivityAt, session?.updatedAt, session?.createdAt].map((value) => Date.parse(value || "") || 0));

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

// Phone home: the agents that wait for an answer apart, before those stopped by a limit or an error; every other one for the list by project.
export function homeSplit(sessions = []) {
  const usable = sessions.filter((session) => session && !session.archived && session.assistant !== "shell");
  const isAsking = (session) => ATTENTION.includes(stateOf(session));
  return { asking: usable.filter(isAsking).sort((a, b) => (stateOf(b) === "waiting") - (stateOf(a) === "waiting") || timeOf(b) - timeOf(a)), others: usable.filter((session) => !isAsking(session)) };
}

export const homeState = stateOf;
export const homeTime = timeOf;

// Thread name from the request: first words, cut on a word boundary.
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
