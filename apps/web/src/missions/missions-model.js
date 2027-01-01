// SPDX-License-Identifier: AGPL-3.0-only
// Missions: what each agent is carrying, from three sources the app already has —
// live sessions (status), board tasks linked to them (origin, progress, lifecycle notes) and the inbox (last output).
import { workedTime } from "../../../../packages/shared/thread-lanes.js";

const DAY_MS = 24 * 3600 * 1000;
export const MISSION_STEPS = ["todo", "doing", "review", "done"];
const OPEN_RANK = { doing: 0, review: 1, todo: 2, done: 3 };

const time = (value) => (typeof value === "number" ? value : Date.parse(value || "")) || 0;
const taskStep = (todo) => (todo.completed || todo.status === "done" ? "done" : MISSION_STEPS.includes(todo.status) ? todo.status : "todo");

// Most relevant task of an agent: one in progress first, then the most recently active.
export function mainTask(tasks) {
  return [...tasks].sort((a, b) => (OPEN_RANK[taskStep(a)] ?? 2) - (OPEN_RANK[taskStep(b)] ?? 2) || time(b.activityAt || b.updatedAt) - time(a.activityAt || a.updatedAt))[0] || null;
}

// Who a feature waits for: the founder (a question), its merge (in review), nobody (the agent is on it) or a nudge that did not help.
export function featureState(feature) {
  if (feature.status === "done") return null;
  if (feature.status === "review") return "review";
  if (feature.question?.text) return "waiting";
  if (feature.status === "blocked" || feature.stalled) return "stalled";
  return feature.status === "inProgress" ? "working" : null;
}

export function missionStatus(session, task) {
  const state = session?.agentStatus?.subagents ? "working" : session?.agentStatus?.state;
  if (session?.mission?.features?.some((feature) => feature.question?.text)) return "needs-you";
  if (state === "working") return "running";
  if (state === "waiting") return "needs-you";
  if (state === "limited" || state === "error") return "blocked";
  if (task && taskStep(task) === "review") return "review";
  if (task && taskStep(task) === "done") return "done";
  if (session?.autonomous?.paused) return "paused";
  return "idle";
}

export function missionOrigin(session, task) {
  if (task) return "task";
  if (session?.autonomous?.mission) return "autonomous";
  if (session?.team) return "team";
  return "manual";
}

// Lifecycle notes written by Noyau on the task, classified so the view can word them for any profile.
export function eventKind(text) {
  const value = String(text || "");
  if (/^PR #\d+ (linked|liée|found)/i.test(value)) return "review";
  if (/merged|fusionn/i.test(value) || /default branch: task done/i.test(value)) return "shipped";
  if (/closed without merging/i.test(value)) return "stopped";
  if (/^(Fin de tour|Turn ended)/i.test(value)) return "progress";
  return "note";
}

export function missionTimeline({ session, task, output }) {
  const events = [];
  if (task?.createdAt) events.push({ at: time(task.createdAt), kind: "created", text: task.text });
  for (const comment of task?.comments || []) {
    if (comment.kind === "agent" || comment.author === "Noyau") events.push({ at: time(comment.createdAt), kind: eventKind(comment.text), text: comment.text });
  }
  if (!task && session?.createdAt) events.push({ at: time(session.createdAt), kind: "started", text: session.description || session.name });
  if (output?.at) events.push({ at: time(output.at), kind: output.kind === "reply" ? "reply" : "asked", text: output.text });
  if (task && taskStep(task) === "done" && task.completedAt) events.push({ at: time(task.completedAt), kind: "done", text: task.text });
  return events.filter((event) => event.at).sort((a, b) => b.at - a.at).slice(0, 8);
}

/** One mission per agent that is busy, carries a task or a mission, or worked in the last day; most urgent first. */
export function buildMissions({ sessions = [], todos = [], inbox = [], now = Date.now() } = {}) {
  const tasksBySession = new Map();
  for (const todo of todos) {
    if (!todo.sessionId) continue;
    const list = tasksBySession.get(todo.sessionId) || [];
    list.push(todo);
    tasksBySession.set(todo.sessionId, list);
  }
  const outputBySession = new Map(inbox.map((item) => [item.sessionId, item]));
  const missions = [];
  for (const session of sessions) {
    if (session.assistant === "shell" || session.core || session.archived) continue;
    const tasks = tasksBySession.get(session.id) || [];
    const task = mainTask(tasks);
    const state = session.agentStatus?.state;
    const recent = now - workedTime(session) < DAY_MS;
    if (!task && !session.mission && !session.autonomous && !recent && !["working", "waiting", "limited"].includes(state)) continue;
    const output = outputBySession.get(session.id) || null;
    const step = task ? taskStep(task) : null;
    missions.push({
      id: session.id,
      session,
      task,
      taskCount: tasks.length,
      title: task?.text || session.mission?.title || session.description || session.name,
      origin: missionOrigin(session, task),
      status: missionStatus(session, task),
      progress: step ? { step, index: MISSION_STEPS.indexOf(step) + 1, total: MISSION_STEPS.length } : null,
      output,
      activityAt: Math.max(workedTime(session), time(output?.at), time(task?.activityAt)),
      timeline: missionTimeline({ session, task, output }),
    });
  }
  const urgency = { "needs-you": 0, blocked: 1, running: 2, review: 3, paused: 4, idle: 5, done: 6 };
  return missions.sort((a, b) => urgency[a.status] - urgency[b.status] || b.activityAt - a.activityAt);
}

export const MISSION_FILTERS = {
  active: (mission) => ["running", "needs-you", "blocked", "review"].includes(mission.status),
  attention: (mission) => ["needs-you", "blocked", "review"].includes(mission.status),
  done: (mission) => ["done", "idle", "paused"].includes(mission.status),
  all: () => true,
};
