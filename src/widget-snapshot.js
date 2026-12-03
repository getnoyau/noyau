// SPDX-License-Identifier: AGPL-3.0-only
// Home-screen widget snapshot: the small, non-secret summary the native widgets read (App Group on iOS, SharedPreferences on Android).
export const WIDGET_SNAPSHOT_VERSION = 1;
export const DONE_WINDOW_MS = 30 * 60 * 1000;
const MAX_AGENTS = 6;
const MAX_TASKS = 4;
const TEXT_LIMIT = 80;
const ENGINE_LABELS = { claude: "Claude", "claude-design": "Claude Design", codex: "Codex", antigravity: "Antigravity", shell: "Terminal" };
const STATE_RANK = { waiting: 0, working: 1, limited: 2, done: 3, idle: 4 };
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Strips links, tokens and control characters so a widget never shows more than a short readable title.
export function widgetText(value, limit = TEXT_LIMIT) {
  const text = String(value ?? "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "…")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

export function widgetAgentState(session, now = Date.now()) {
  const status = session?.agentStatus || {};
  if (status.blocked || status.state === "waiting") return "waiting";
  if (status.state === "working" || status.subagents) return "working";
  if (status.state === "limited") return "limited";
  const activity = Date.parse(session?.activityAt || "") || Number(session?.activityAt) || 0;
  return activity && now - activity >= 0 && now - activity < DONE_WINDOW_MS ? "done" : "idle";
}

function lowestWindow(windows) {
  const values = windows.map((window) => Number(window?.remainingPercent)).filter(Number.isFinite);
  return values.length ? Math.max(0, Math.min(100, Math.round(Math.min(...values)))) : null;
}

export function widgetQuotas(quotas = {}) {
  if (!quotas || typeof quotas !== "object" || Array.isArray(quotas)) return [];
  const rows = [
    { engine: "claude", name: "Claude", percent: lowestWindow([quotas.claude?.fiveHour, quotas.claude?.sevenDay].filter(Boolean)) },
    { engine: "codex", name: "Codex", percent: lowestWindow(quotas.codex?.windows || []) },
    { engine: "antigravity", name: "Antigravity", percent: lowestWindow(quotas.antigravity?.windows || []) },
  ];
  return rows.filter((row) => row.percent !== null);
}

function dueTime(todo) {
  const time = Date.parse(todo?.dueDate || "");
  return Number.isFinite(time) ? time : null;
}

export function widgetTasks(todos = [], now = Date.now()) {
  const open = (Array.isArray(todos) ? todos : []).filter((todo) => todo && todo.status !== "done" && !todo.archived && widgetText(todo.text || todo.title));
  return open
    .map((todo) => ({ todo, due: dueTime(todo) }))
    .sort((a, b) => {
      if ((a.due !== null) !== (b.due !== null)) return a.due !== null ? -1 : 1;
      if (a.due !== null && a.due !== b.due) return a.due - b.due;
      const priority = (PRIORITY_RANK[a.todo.priority] ?? 1) - (PRIORITY_RANK[b.todo.priority] ?? 1);
      if (priority) return priority;
      return (Date.parse(b.todo.activityAt || "") || 0) - (Date.parse(a.todo.activityAt || "") || 0);
    })
    .slice(0, MAX_TASKS)
    .map(({ todo, due }) => ({
      id: String(todo.id || ""),
      title: widgetText(todo.text || todo.title),
      due: due === null ? "" : new Date(due).toISOString(),
      overdue: due !== null && due < now,
      priority: PRIORITY_RANK[todo.priority] === undefined ? "medium" : todo.priority,
      review: todo.status === "review",
    }));
}

// labels: already translated strings (the native side never translates server data).
export function buildWidgetSnapshot({ sessions = [], quotas = {}, todos = null, projects = [], labels = {}, now = Date.now() } = {}) {
  const projectNames = new Map((projects || []).map((project) => [project.id, project.name]));
  const agents = (Array.isArray(sessions) ? sessions : [])
    .filter((session) => session?.id && !session.archived)
    .map((session, index) => ({ session, index, state: widgetAgentState(session, now) }));
  const counts = { working: 0, waiting: 0, done: 0, limited: 0, total: agents.length };
  for (const { state } of agents) if (state in counts) counts[state] += 1;
  const ranked = [...agents].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.index - b.index);
  const rows = ranked.slice(0, MAX_AGENTS).map(({ session, state }) => ({
    id: String(session.id),
    name: widgetText(session.name, 40) || "Agent",
    engine: ENGINE_LABELS[session.assistant] || widgetText(session.assistant, 20),
    state,
    project: widgetText(projectNames.get(session.projectId) || "", 32),
  }));
  const quotaRows = widgetQuotas(quotas);
  const top = rows[0] || null;
  const topQuota = top ? quotaRows.find((row) => row.name === top.engine.split(" ")[0]) : null;
  return {
    v: WIDGET_SNAPSHOT_VERSION,
    updatedAt: now,
    counts,
    agents: rows,
    quotas: quotaRows.map(({ name, percent }) => ({ name, percent })),
    tasks: todos === null ? null : widgetTasks(todos, now),
    topQuota: topQuota ? topQuota.percent : null,
    labels: Object.fromEntries(Object.entries(labels).map(([key, value]) => [key, widgetText(value, 60)])),
  };
}

// Stable key: the native side is only written when something visible changed (updatedAt aside).
export function widgetSnapshotKey(snapshot) {
  const { updatedAt, ...rest } = snapshot || {};
  return JSON.stringify(rest);
}
