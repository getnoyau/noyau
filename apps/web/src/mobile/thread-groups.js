// SPDX-License-Identifier: AGPL-3.0-only
import { trKey } from "../i18n.js";
import { sessionState, ATTENTION_STATES } from "../shell/relative-time.js";
import { threadLane } from "../../../../packages/shared/thread-lanes.js";

export const NO_PROJECT = "__none__";
export const threadTime = (session) => Math.max(Date.parse(session.activityAt || "") || 0, Date.parse(session.createdAt || "") || 0);
const recent = (a, b) => (Number(Boolean(b.favorite)) - Number(Boolean(a.favorite))) || (threadTime(b) - threadTime(a)) || String(a.name || "").localeCompare(String(b.name || ""), "fr");

export function filterThreads(sessions, { query = "", filter = "all", project = "", locale = "fr" } = {}) {
  const term = query.trim().toLocaleLowerCase(locale);
  return sessions.filter((session) => {
    const state = sessionState(session);
    if (filter === "attention" && !ATTENTION_STATES.includes(state)) return false;
    if (filter === "working" && state !== "working") return false;
    if (project && (project === NO_PROJECT ? Boolean(session.projectId) : session.projectId !== project)) return false;
    if (!term) return true;
    return `${session.name || ""} ${session.project?.name || ""} ${session.description || ""}`.toLocaleLowerCase(locale).includes(term);
  }).sort(recent);
}

// Projects sorted by most recent activity; "No project" always last.
export function groupThreads(sessions, projects = [], noProjectName = trKey("plans.noProject")) {
  const map = new Map();
  for (const session of sessions) {
    const id = session.projectId && projects.some((item) => item.id === session.projectId) ? session.projectId : (session.projectId && session.project?.name ? session.projectId : NO_PROJECT);
    if (!map.has(id)) map.set(id, { id, name: id === NO_PROJECT ? noProjectName : projects.find((item) => item.id === id)?.name || session.project?.name, sessions: [], time: 0 });
    const group = map.get(id);
    group.sessions.push(session);
    group.time = Math.max(group.time, threadTime(session));
  }
  const groups = [...map.values()];
  groups.forEach((group) => group.sessions.sort(recent));
  return groups.sort((a, b) => (Number(a.id === NO_PROJECT) - Number(b.id === NO_PROJECT)) || (b.time - a.time));
}

// "Threads" screen sort: pinned and recent first, then the rest by the saved choice.
export const THREAD_SORTS = ["project", "recent", "name", "state"];
export const RECENT_COUNT = 5;
const STATE_ORDER = [["attention", trKey("threads.toHandle")], ["working", "common.workingLane"], ["available", "api.availablePlural"], ["snoozed", trKey("admin.paused")], ["settled", trKey("threads.settledSingular")]];
const seenAt = (session, interactions = {}) => Math.max(Number(interactions?.[session.id]) || 0, threadTime(session));
const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "fr", { sensitivity: "base" });

// Most recently opened or active threads, excluding pinned, paused and resolved.
export function recentThreads(sessions, { interactions = {}, now = Date.now(), count = RECENT_COUNT, exclude = new Set() } = {}) {
  return sessions
    .filter((session) => !session.favorite && !exclude.has(session.id) && !["snoozed", "settled"].includes(threadLane(session, { now, interactedAt: interactions?.[session.id] })))
    .sort((a, b) => seenAt(b, interactions) - seenAt(a, interactions) || byName(a, b))
    .slice(0, count);
}

function stateKey(session, now, interactions) {
  const state = sessionState(session);
  if (ATTENTION_STATES.includes(state)) return "attention";
  if (state === "working") return "working";
  const lane = threadLane(session, { now, interactedAt: interactions?.[session.id] });
  return lane === "snoozed" || lane === "settled" ? lane : "available";
}

// Sections shown with no search or filter: [{ id, name, sessions, kind }]. Names are in French, translated by the caller.
export function threadSections(all, { sort = "project", projects = [], interactions = {}, now = Date.now() } = {}) {
  // The core Noyau agent drives the platform: it sits alone above every section.
  const core = all.find((session) => session.core);
  const sessions = core ? all.filter((session) => session !== core) : all;
  const pinned = sessions.filter((session) => session.favorite).sort((a, b) => seenAt(b, interactions) - seenAt(a, interactions) || byName(a, b));
  const rest = sessions.filter((session) => !session.favorite);
  const sections = core ? [{ id: "core", name: core.name, kind: "core", sessions: [core] }] : [];
  if (pinned.length) sections.push({ id: "pinned", name: trKey("shell.pinned"), kind: "lane", sessions: pinned });
  // In "Recent" sort, the list itself starts with recent threads: no duplicate section.
  // "No project" does not repeat threads from "Recent"; projects stay complete.
  let grouped = rest;
  if (sort !== "recent") {
    const recent = recentThreads(sessions, { interactions, now });
    if (recent.length) sections.push({ id: "recent", name: trKey("inbox.recent"), kind: "lane", sessions: recent });
    const shown = new Set(recent.map((session) => session.id));
    grouped = rest.filter((session) => session.projectId || !shown.has(session.id));
  }
  if (sort === "recent") sections.push({ id: "all", name: trKey("misc.allThreads"), kind: "flat", sessions: [...rest].sort((a, b) => seenAt(b, interactions) - seenAt(a, interactions) || byName(a, b)) });
  else if (sort === "name") sections.push({ id: "all", name: trKey("misc.z"), kind: "flat", sessions: [...rest].sort(byName) });
  else if (sort === "state") {
    for (const [key, name] of STATE_ORDER) {
      const items = rest.filter((session) => stateKey(session, now, interactions) === key).sort((a, b) => seenAt(b, interactions) - seenAt(a, interactions) || byName(a, b));
      if (items.length) sections.push({ id: `state-${key}`, name, kind: "state", sessions: items });
    }
  } else sections.push(...groupThreads(grouped, projects).map((group) => ({ ...group, kind: "project" })));
  return sections.filter((section) => section.sessions.length);
}
