// SPDX-License-Identifier: AGPL-3.0-only
import { Capacitor, registerPlugin } from "@capacitor/core";
import { LANGUAGE, tr, trCount } from "./i18n.js";
import { buildWidgetSnapshot, widgetSnapshotKey } from "./widget-snapshot.js";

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
    command: tr("Lance une commande"),
    read: tr("Lit le code"),
    edit: tr("Modifie le code"),
    web: tr("Cherche sur le web"),
    subagents: tr("Pilote ses sous-agents"),
    plan: tr("Planifie"),
    compact: tr("Compacte le contexte"),
  };
}

const supported = () => Capacitor.isNativePlatform() && ["ios", "android"].includes(Capacitor.getPlatform());

function widgetLabels(counts) {
  return {
    brand: "NOYAU",
    headline: counts.working ? trCount(counts.working, "{0} actif", "{0} actifs") : counts.waiting ? trCount(counts.waiting, "{0} attend ta réponse", "{0} attendent ta réponse") : counts.total ? tr("Tout est calme") : tr("Aucun agent"),
    waiting: trCount(counts.waiting, "{0} en attente", "{0} en attente"),
    working: tr("Au travail"),
    waitingState: tr("Attend ta réponse"),
    done: tr("Fini"),
    idle: tr("Disponible"),
    limited: tr("Quota atteint"),
    agents: tr("Agents"),
    tasks: tr("Tâches"),
    quotas: tr("Quotas"),
    noTasks: tr("Aucune tâche ouverte"),
    agentWaiting: tr("{0} attend ta réponse", "{0}"),
    noAgents: tr("Aucun agent"),
    overdue: tr("En retard"),
    newMessage: tr("Message"),
    dictate: tr("Dicter"),
    newAgent: tr("Nouvel agent"),
  };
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
      const key = widgetSnapshotKey(snapshot);
      if (key === lastKey && now - lastSentAt < RESEND_EVERY_MS) return;
      lastKey = key;
      lastSentAt = now;
      const top = snapshot.agents[0];
      await NoyauLiveWidget.syncState({
        snapshot: JSON.stringify(snapshot),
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
