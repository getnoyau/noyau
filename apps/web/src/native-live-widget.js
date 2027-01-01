// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin } from "@capacitor/core";
import { LANGUAGE, tr, trCount } from "./i18n.js";
import { buildWidgetSnapshot, widgetProjectLogos, widgetSnapshotKey } from "./widget-snapshot.js";
import { cachedProjectImage, readProjectThumb } from "./project-image-cache.js";
import { profileCacheKey } from "./app/profile.js";

const NoyauLiveWidget = registerPlugin("NoyauLiveWidget");
const TODOS_EVERY_MS = 3 * 60 * 1000;
const RESEND_EVERY_MS = 5 * 60 * 1000;
let lastKey = "";
let lastSentAt = 0;
let todosAt = 0;
let todos = [];
let pending = null;
// First time each agent was seen working or waiting: the timer's start when the server has no date for it.
const seenSince = new Map();

function trackedSince(sessions, now) {
  const active = new Set();
  for (const session of sessions || []) {
    const state = session?.agentStatus?.blocked || session?.agentStatus?.state === "waiting" ? "waiting" : session?.agentStatus?.state === "working" || session?.agentStatus?.subagents ? "working" : null;
    if (!session?.id || !state) continue;
    active.add(session.id);
    const seen = seenSince.get(session.id);
    if (!seen || seen.state !== state) seenSince.set(session.id, { state, at: now });
  }
  for (const id of [...seenSince.keys()]) if (!active.has(id)) seenSince.delete(id);
  return (session) => seenSince.get(session.id)?.at ?? null;
}

function toolLabels() {
  return {
    command: tr("native.runningCommand"),
    read: tr("native.readingCode"),
    edit: tr("native.editingCode"),
    web: tr("native.searchingWeb"),
    subagents: tr("native.runningSubagents"),
    plan: tr("native.planningAgentState"),
    compact: tr("native.compactingContext"),
  };
}

const supported = () => Capacitor.isNativePlatform() && ["ios", "android"].includes(Capacitor.getPlatform());

function widgetLabels(counts) {
  return {
    brand: "NOYAU",
    headline: counts.working ? trCount(counts.working, "native.active", "native.activePlural") : counts.waiting ? trCount(counts.waiting, "common.waitingReply", "native.waiting2") : counts.total ? tr("native.allQuiet") : tr("native.noAgent"),
    waiting: trCount(counts.waiting, "common.pending2", "common.pending2"),
    working: tr("common.workingLane"),
    waitingState: tr("native.waiting"),
    done: tr("native.doneFinished"),
    idle: tr("common.available"),
    limited: tr("native.quotaReached"),
    agents: tr("common.agents"),
    tasks: tr("common.tasks"),
    quotas: tr("common.quotas"),
    noTasks: tr("common.noOpenTasks"),
    agentWaiting: tr("common.waitingReply", "{0}"),
    noAgents: tr("native.noAgent"),
    overdue: tr("native.overdue"),
    newMessage: tr("common.message"),
    dictate: tr("common.dictate"),
    newAgent: tr("common.newAgent"),
    reply: tr("native.reply"),
    moreAgents: tr("native.moreAgents", "{0}"),
    asOf: tr("native.asOf", "{0}"),
  };
}

// Thumbnails the app already keeps; a missing one is fetched for the next turn.
function projectImages(logos) {
  const images = {};
  for (const [projectId, src] of Object.entries(logos)) {
    const thumb = readProjectThumb(src);
    if (thumb) images[projectId] = thumb;
    else void cachedProjectImage(src, profileCacheKey("images")).catch(() => {});
  }
  return images;
}

async function freshTodos(loadTodos, now) {
  if (typeof loadTodos !== "function" || now - todosAt < TODOS_EVERY_MS) return todos;
  todosAt = now;
  try { todos = (await loadTodos())?.todos || []; } catch { /* keep the last known tasks */ }
  return todos;
}

// Pushes the widget snapshot to the native side; identical snapshots are skipped, but resent every 5 min so the widget's "updated" time stays honest.
export async function syncNativeLiveWidget({ sessions = [], quotas = {}, projects = [], loadTodos = null } = {}) {
  if (!supported()) return;
  const run = async () => {
    try {
      const now = Date.now();
      const tasks = await freshTodos(loadTodos, now);
      const draft = buildWidgetSnapshot({ sessions, quotas, projects, todos: tasks, toolLabels: toolLabels(), since: trackedSince(sessions, now), lang: LANGUAGE, now });
      const snapshot = { ...draft, labels: widgetLabels(draft.counts) };
      const images = projectImages(widgetProjectLogos(snapshot, { sessions, projects }));
      const key = widgetSnapshotKey(snapshot) + JSON.stringify(images);
      if (key === lastKey && now - lastSentAt < RESEND_EVERY_MS) return;
      lastKey = key;
      lastSentAt = now;
      const top = snapshot.agents[0];
      await NoyauLiveWidget.syncState({
        snapshot: JSON.stringify(snapshot),
        images,
        workingCount: snapshot.counts.working,
        waitingCount: snapshot.counts.waiting,
        totalCount: snapshot.counts.total,
        topAgentName: top?.name || "",
        topAgentId: top?.id || "",
        topEngine: top?.engine || "",
        quotaSummary: snapshot.quotas.slice(0, 2).map((row) => `${row.name} ${row.percent}%`).join(" · "),
        quotaPercent: snapshot.topQuota ?? -1,
      });
    } catch {
      // Widgets are best effort: Live Activities may be disabled and older builds lack the plugin.
    }
  };
  // One sync at a time; the latest state wins.
  pending = (pending || Promise.resolve()).then(run);
  return pending;
}

// Signing out must leave nothing on the home screen.
export async function clearNativeLiveWidget() {
  lastKey = "";
  lastSentAt = 0;
  todosAt = 0;
  todos = [];
  seenSince.clear();
  if (!supported()) return;
  try { await NoyauLiveWidget.clearState(); } catch { /* older native builds */ }
}
