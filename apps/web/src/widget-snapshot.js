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
// Tool names (apps/server/agent-status.js paneCurrentTool) grouped into what a person understands at a glance.
const TOOL_KINDS = {
  Bash: "command", BashOutput: "command",
  Read: "read", Grep: "read", Glob: "read", LS: "read",
  Edit: "edit", MultiEdit: "edit", Write: "edit", NotebookEdit: "edit",
  WebFetch: "web", WebSearch: "web",
  Task: "subagents", Agent: "subagents",
  TodoWrite: "plan",
};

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

export function widgetToolKind(status = {}) {
  if (status.compacting) return "compact";
  if (status.subagents && status.state === "working") return "subagents";
  return TOOL_KINDS[status.tool] || null;
}

function timeOf(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : null;
}

// The open task an agent is working on: the most recently touched one linked to its session.
export function widgetAgentTask(todos, sessionId) {
  if (!Array.isArray(todos) || !sessionId) return "";
  const linked = todos.filter((todo) => todo?.sessionId === sessionId && !todo.completed && todo.status !== "done" && !todo.archived);
  linked.sort((a, b) => (timeOf(b.activityAt) || timeOf(b.createdAt) || 0) - (timeOf(a.activityAt) || timeOf(a.createdAt) || 0));
  return linked.length ? widgetText(linked[0].text || linked[0].title, 60) : "";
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
  const open = (Array.isArray(todos) ? todos : []).filter((todo) => todo && !todo.completed && todo.status !== "done" && !todo.archived && widgetText(todo.text || todo.title));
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

// The logo address of each project an active agent works in, for the small images the native widgets show.
export function widgetProjectLogos(snapshot, { sessions = [], projects = [] } = {}) {
  const logos = {};
  for (const { projectId } of snapshot?.agents || []) {
    if (!projectId || projectId in logos) continue;
    const src = (projects || []).find((project) => project.id === projectId)?.logoUrl
      || (sessions || []).find((session) => session.projectId === projectId && session.logoUrl)?.logoUrl;
    if (src) logos[projectId] = src;
  }
  return logos;
}

// labels: already translated strings (the native side never translates server data).
// toolLabels: translated text per tool kind; since(session, state): fallback start time when the server gave none.
export function buildWidgetSnapshot({ sessions = [], quotas = {}, todos = null, projects = [], labels = {}, toolLabels = {}, since = null, lang = "", now = Date.now() } = {}) {
  const projectNames = new Map((projects || []).map((project) => [project.id, project.name]));
  const agents = (Array.isArray(sessions) ? sessions : [])
    .filter((session) => session?.id && !session.archived)
    .map((session, index) => ({ session, index, state: widgetAgentState(session, now) }));
  const counts = { working: 0, waiting: 0, done: 0, limited: 0, total: agents.length };
  for (const { state } of agents) if (state in counts) counts[state] += 1;
  const ranked = [...agents].sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.index - b.index);
  const rows = ranked.slice(0, MAX_AGENTS).map(({ session, state }) => {
    const active = state === "working" || state === "waiting";
    const task = active ? widgetAgentTask(todos, session.id) : "";
    const kind = state === "working" ? widgetToolKind(session.agentStatus) : null;
    const started = active ? timeOf(session.agentStatus?.since) ?? (typeof since === "function" ? since(session, state) : null) : null;
    return {
      id: String(session.id),
      name: widgetText(session.name, 40) || "Agent",
      engine: ENGINE_LABELS[session.assistant] || widgetText(session.assistant, 20),
      state,
      project: widgetText(projectNames.get(session.projectId) || session.project?.name || "", 32),
      task,
      tool: kind ? widgetText(toolLabels[kind] || "", 40) : "",
      // A server clock slightly ahead must not show a negative timer.
      since: started !== null ? Math.min(started, now) : null,
      projectId: session.projectId ? String(session.projectId) : "",
    };
  });
  const quotaRows = widgetQuotas(quotas);
  const top = rows[0] || null;
  const topQuota = top ? quotaRows.find((row) => row.name === top.engine.split(" ")[0]) : null;
  return {
    v: WIDGET_SNAPSHOT_VERSION,
    updatedAt: now,
    lang: widgetText(lang, 8),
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
