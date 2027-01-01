// SPDX-License-Identifier: AGPL-3.0-only
// Native MCP endpoint (Streamable HTTP, stateless JSON responses) for outside clients holding an API token.
// Every tool goes back through Noyau's own HTTP API with the caller's credentials, so a tool can never do
// more than the token's profile and scope allow; tools above the scope are not even listed.
import { apiTokenScopeAtLeast } from "./api-tokens.js";
import { GOOGLE_TOOL_PARAMS, GOOGLE_TOOLS } from "../../packages/shared/google-connectors.js";

const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = [
  "Noyau is the user's local control center: AI agents (Claude, Codex) in tmux, projects, tasks, calendar, machine.",
  "Start with overview for a global state. A thread = an agent; target it by name, alias or id (fuzzy match).",
  "To make an agent work: thread_launch or thread_send, then thread_wait with the returned after value.",
  "Short task references (*XXXX) and full ids are accepted everywhere.",
].join(" ");

const reference = (id) => `*${String(id || "").split("-").pop().slice(-4).toUpperCase()}`;
const clip = (value, max = 400) => {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

function compactTodo(todo, projects) {
  return {
    id: todo.id,
    ref: reference(todo.id),
    text: clip(todo.text, 300),
    status: todo.status,
    priority: todo.priority ?? null,
    dueDate: todo.dueDate ?? null,
    project: projects.get(todo.projectId) ?? null,
    assignee: todo.assignee ?? null,
    takenBy: todo.takenBy ?? null,
    comments: Array.isArray(todo.comments) ? todo.comments.length : 0,
  };
}

async function projectNames(api) {
  const { projects = [] } = await api("GET", "/api/projects");
  return new Map(projects.map((project) => [project.id, project.name]));
}

async function resolveProjectId(api, project) {
  if (!project) return undefined;
  const { projects = [] } = await api("GET", "/api/projects");
  const needle = String(project).toLowerCase();
  const match = projects.find((p) => p.id === project) || projects.find((p) => p.name?.toLowerCase() === needle)
    || projects.find((p) => p.name?.toLowerCase().includes(needle));
  if (!match) throw new Error(`Project not found: ${project}`);
  return match.id;
}

async function resolveTodoId(api, idOrRef) {
  const value = String(idOrRef || "").trim();
  if (!value.startsWith("*")) return value;
  const { todos = [] } = await api("GET", "/api/todos");
  const matches = todos.filter((todo) => reference(todo.id) === value.toUpperCase());
  if (matches.length !== 1) throw new Error(matches.length ? `Ambiguous reference: ${value}` : `Task not found: ${value}`);
  return matches[0].id;
}

const str = (description) => ({ type: "string", description });
const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const enc = encodeURIComponent;

export const TOOLS = [
  {
    name: "overview",
    title: "Overview",
    description: "Global state in one call: agents (state, project), inbox (pending questions and approvals), machine power and sensors.",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const [sessions, inbox, power, hardware] = await Promise.all([
        api("GET", "/api/sessions"), api("GET", "/api/inbox"),
        api("GET", "/api/system/power").catch(() => null), api("GET", "/api/system/hardware").catch(() => null),
      ]);
      return {
        agents: (sessions.sessions || []).map((s) => ({
          name: s.name, assistant: s.assistant, project: s.project?.name ?? null,
          state: s.agentStatus?.state ?? null, label: s.agentStatus?.label ?? null, activityAt: s.workedAt ?? s.activityAt ?? null,
        })),
        inbox: (inbox.items || []).map((item) => ({ kind: item.kind, agent: item.name, text: clip(item.text, 240), at: item.at ?? null })),
        power: power && { sleeping: power.sleeping, workingAgents: power.workingAgents, canSleep: power.canSleep },
        hardware: hardware && {
          cpuTemp: hardware.cpuTemp, ssdTemp: hardware.ssdTemp, fanRpm: hardware.fanRpm, state: hardware.state,
          cpuPercent: hardware.cpu?.usagePercent ?? null, memoryPercent: hardware.memory?.percent ?? null, battery: hardware.battery ?? null,
        },
      };
    },
  },
  {
    name: "todos_list",
    title: "List tasks",
    description: "Profile tasks. Filters: status (open = todo+review), project (name or id), query (text).",
    inputSchema: obj({
      status: { type: "string", enum: ["open", "todo", "review", "done", "all"], description: "default open" },
      project: str("project name or id"), query: str("search text"),
      limit: { type: "integer", minimum: 1, maximum: 200, description: "default 50" },
    }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const [{ todos = [] }, projects] = await Promise.all([api("GET", "/api/todos"), projectNames(api)]);
      const status = args.status || "open";
      const projectId = args.project ? await resolveProjectId(api, args.project) : null;
      const query = args.query?.toLowerCase();
      const list = todos.filter((todo) => (status === "all" || (status === "open" ? todo.status !== "done" : todo.status === status))
        && (!projectId || todo.projectId === projectId) && (!query || String(todo.text).toLowerCase().includes(query)));
      return { total: list.length, todos: list.slice(0, args.limit || 50).map((todo) => compactTodo(todo, projects)) };
    },
  },
  {
    name: "todo_create",
    title: "Create a task",
    description: "Adds a task. priority: high|medium|low; dueDate ISO (YYYY-MM-DD).",
    inputSchema: obj({
      text: str("title"), project: str("project name or id"), dueDate: str("YYYY-MM-DD"),
      priority: { type: "string", enum: ["high", "medium", "low"] }, assignee: str("agent or person"),
    }, ["text"]),
    scope: "agents",
    async run(api, args, ctx) {
      const projectId = await resolveProjectId(api, args.project);
      const body = { text: args.text, projectId, dueDate: args.dueDate, priority: args.priority, assignee: args.assignee, authorKind: "agent", author: ctx.callerName };
      const { todo } = await api("POST", "/api/todos", body);
      return { created: { id: todo.id, ref: reference(todo.id), text: todo.text, status: todo.status } };
    },
  },
  {
    name: "todo_update",
    title: "Update a task",
    description: "Changes a task's status (todo|review|done), text, priority, due date or assignee (id or *REF).",
    inputSchema: obj({
      id: str("full id or *XXXX reference"), status: { type: "string", enum: ["todo", "review", "done"] },
      text: str("new text"), priority: { type: ["string", "null"], enum: ["high", "medium", "low", null] },
      dueDate: { type: ["string", "null"], description: "YYYY-MM-DD or null" }, assignee: { type: ["string", "null"] },
    }, ["id"]),
    annotations: { idempotentHint: true },
    scope: "agents",
    async run(api, args) {
      const id = await resolveTodoId(api, args.id);
      const { id: _drop, ...patch } = args;
      const { todo } = await api("PATCH", `/api/todos/${enc(id)}`, patch);
      return { updated: { id: todo.id, ref: reference(todo.id), text: todo.text, status: todo.status, priority: todo.priority ?? null, dueDate: todo.dueDate ?? null } };
    },
  },
  {
    name: "todo_comment",
    title: "Comment on a task",
    description: "Adds a follow-up comment to a task (id or *REF).",
    inputSchema: obj({ id: str("id or *XXXX"), text: str("comment") }, ["id", "text"]),
    scope: "agents",
    async run(api, args, ctx) {
      const id = await resolveTodoId(api, args.id);
      await api("POST", `/api/todos/${enc(id)}/comments`, { text: args.text, authorKind: "agent", author: ctx.callerName });
      return { ok: true, ref: reference(id) };
    },
  },
  {
    name: "projects_list",
    title: "Projects",
    description: "Profile projects (id, name, folder).",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const { projects = [] } = await api("GET", "/api/projects");
      return projects.map((p) => ({ id: p.id, name: p.name, rootPath: p.rootPath ?? null, shared: Boolean(p.shared) }));
    },
  },
  {
    name: "thread_list",
    title: "Threads",
    description: "Profile threads (agents): id, name, engine, project, state working|available|waiting|limited, supervised = asks for permission before acting.",
    inputSchema: obj({ project: str("project name or id (optional)") }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const query = args.project ? `?project=${enc(args.project)}` : "";
      const { threads = [] } = await api("GET", `/api/threads${query}`);
      return threads;
    },
  },
  {
    name: "thread_read",
    title: "Read a thread",
    description: "Latest messages, last reply and state of a thread (name, alias or id).",
    inputSchema: obj({ thread: str("thread name, alias or id"), limit: { type: "integer", minimum: 1, maximum: 50, description: "default 15" } }, ["thread"]),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const data = await api("GET", `/api/threads/${enc(args.thread)}?limit=${args.limit || 15}`);
      return { ...data, messages: (data.messages || []).map((m) => ({ ...m, text: clip(m.text, 1200) })) };
    },
  },
  {
    name: "thread_launch",
    title: "Launch a thread",
    description: "Launches a new agent with instructions. With a limited token, the thread asks for permission before acting. Follow up with thread_wait (after: 0).",
    inputSchema: obj({
      prompt: str("initial instructions"), project: str("project name or id"), name: str("thread name"),
      assistant: { type: "string", enum: ["claude", "codex", "antigravity"] }, model: str("optional model"),
      worktree: { type: "boolean", description: "separate git folder on a dedicated branch" },
    }, ["prompt"]),
    scope: "agents",
    async run(api, args) {
      const projectId = await resolveProjectId(api, args.project);
      return api("POST", "/api/threads", { prompt: args.prompt, project: projectId, name: args.name, assistant: args.assistant, model: args.model, worktree: args.worktree === true });
    },
  },
  {
    name: "thread_send",
    title: "Write to a thread",
    description: "Sends a message to an existing thread (prefixed with its origin). Returns after, to pass to thread_wait to get the reply.",
    inputSchema: obj({ thread: str("name, alias or id"), message: str("message") }, ["thread", "message"]),
    scope: "agents",
    async run(api, args) {
      return api("POST", `/api/threads/${enc(args.thread)}/messages`, { message: args.message });
    },
  },
  {
    name: "thread_wait",
    title: "Wait for a thread reply",
    description: "Waits for a thread's turn to end and returns its reply. status: done, waiting (waiting for the user), limited, stopped, timeout, idle.",
    inputSchema: obj({
      thread: str("name, alias or id"), after: { type: "integer", minimum: 0, description: "after value returned by thread_send or thread_launch" },
      timeoutSeconds: { type: "integer", minimum: 5, maximum: 600, description: "default 120" },
    }, ["thread"]),
    annotations: { readOnlyHint: true },
    async run(api, args, ctx) {
      const deadline = ctx.now() + (args.timeoutSeconds || 120) * 1000;
      const after = Number.isInteger(args.after) ? `&after=${args.after}` : "";
      for (;;) {
        const slice = Math.max(1, Math.min(25, Math.ceil((deadline - ctx.now()) / 1000)));
        const result = await api("GET", `/api/threads/${enc(args.thread)}/wait?timeout=${slice}${after}`);
        if (result.status !== "timeout" || ctx.now() >= deadline) return result;
      }
    },
  },
  {
    name: "thread_stop",
    title: "Stop a thread",
    description: "Stops and deletes a thread (its session). Irreversible for the current session.",
    inputSchema: obj({ thread: str("name, alias or id") }, ["thread"]),
    annotations: { destructiveHint: true },
    scope: "agents",
    async run(api, args) {
      const data = await api("POST", `/api/threads/${enc(args.thread)}/stop`, {});
      return { stopped: Boolean(data.stopped), name: data.name ?? args.thread };
    },
  },
  {
    name: "inbox",
    title: "Inbox",
    description: "What is waiting for the user: agent questions, plans to approve, limits reached, replies.",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const { items = [] } = await api("GET", "/api/inbox");
      return items.map((item) => ({ kind: item.kind, agent: item.name, assistant: item.assistant, text: clip(item.text, 800), at: item.at ?? null, sessionId: item.sessionId }));
    },
  },
  {
    name: "notes_search",
    title: "Search project notes",
    description: "Markdown notes from project notebooks (personal notes stay hidden from agents). query: words, \"phrase\", tag:x, -excluded. Without query: the most recent.",
    inputSchema: obj({ project: str("project name or id"), query: str("search"), limit: { type: "integer", minimum: 1, maximum: 100, description: "default 20" } }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const projectId = await resolveProjectId(api, args.project);
      const params = new URLSearchParams({ limit: String(args.limit || 20) });
      if (projectId) params.set("project", projectId);
      if (args.query) params.set("q", args.query);
      const data = await api("GET", `/api/notes?${params}`);
      return { total: data.total, notes: data.notes.map(({ id, title, projectId: project, folder, tags, snippet: excerpt, updatedAt }) => ({ id, title, project, folder, tags, snippet: excerpt, updatedAt: new Date(updatedAt).toISOString() })) };
    },
  },
  {
    name: "note_read",
    title: "Read a note",
    description: "Full Markdown content of a project note (id from notes_search). note_write uses updatedAt to avoid overwriting a change.",
    inputSchema: obj({ id: str("note id") }, ["id"]),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const { note } = await api("GET", `/api/notes/${enc(args.id)}`);
      return { id: note.id, title: note.title, folder: note.folder, tags: note.tags, body: note.body, access: note.access, updatedAt: note.updatedAt, backlinks: note.backlinks };
    },
  },
  {
    name: "note_write",
    title: "Write a project note",
    description: "Without id: creates a note in the project notebook. With id: replaces the content; mode append adds to the end. Passing updatedAt (read by note_read) refuses the write if someone changed the note in the meantime. Internal links: [text](?session=ID), (?todo=ID), (?note=ID).",
    inputSchema: obj({
      id: str("note to update"), project: str("project name or id (creation)"), title: str("title"), body: str("Markdown"),
      mode: { type: "string", enum: ["replace", "append"], description: "default replace" }, tags: { type: "array", items: { type: "string" } }, folder: str("folder, e.g. Decisions/2026"),
      updatedAt: { type: "integer", description: "version read" },
    }),
    scope: "agents",
    async run(api, args) {
      if (!args.id) {
        if (!args.project) throw new Error("Specify the project for the new note.");
        const projectId = await resolveProjectId(api, args.project);
        const { note } = await api("POST", "/api/notes", { projectId, title: args.title, body: args.body || "", tags: args.tags, folder: args.folder });
        return { created: { id: note.id, title: note.title, updatedAt: note.updatedAt } };
      }
      const patch = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.tags !== undefined) patch.tags = args.tags;
      if (args.folder !== undefined) patch.folder = args.folder;
      if (args.updatedAt !== undefined) patch.baseUpdatedAt = args.updatedAt;
      if (args.body !== undefined) {
        if (args.mode === "append") {
          const { note } = await api("GET", `/api/notes/${enc(args.id)}`);
          patch.body = `${note.body.replace(/\s+$/, "")}\n\n${args.body}`;
          patch.baseUpdatedAt ??= note.updatedAt;
        } else patch.body = args.body;
      }
      const { note } = await api("PATCH", `/api/notes/${enc(args.id)}`, patch);
      return { updated: { id: note.id, title: note.title, updatedAt: note.updatedAt } };
    },
  },
  {
    name: "usage",
    title: "Usage and costs",
    description: "Tokens per model (input, output, cache write and read) and equivalent API cost in USD over a period. cost = null: model without a known price. Remaining limits are in overview.",
    inputSchema: obj({ period: { type: "string", enum: ["24h", "7d", "30d", "90d"], description: "default 7d" } }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const data = await api("GET", `/api/usage?period=${args.period || "7d"}`);
      if (data.status !== "ok") return { status: data.status, note: "First calculation in progress. Try again in a minute." };
      return {
        period: data.period, totals: data.totals,
        models: data.models.map(({ provider, model, aliases, input, output, cacheWrite, cacheRead, messages, cost, priceSource }) => ({ provider, model, aliases, input, output, cacheWrite, cacheRead, messages, cost, priceSource })),
        unsplit: data.unsplit, days: data.days.map(({ day, cost, tokens }) => ({ day, cost, tokens })),
      };
    },
  },
  {
    name: "system_status",
    title: "Noyau machine",
    description: "Resources (CPU, RAM, GPU, disk, large processes), sensors and power state of the machine hosting Noyau.",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const [resources, hardware, power] = await Promise.all([
        api("GET", "/api/system/resources"), api("GET", "/api/system/hardware").catch(() => null), api("GET", "/api/system/power").catch(() => null),
      ]);
      return {
        cpu: resources.cpu, memory: resources.memory, gpus: resources.gpus, disk: resources.disk,
        topCpu: (resources.topCpu || []).slice(0, 5), hints: resources.hints, hardware, power,
      };
    },
  },
  {
    name: "power",
    title: "Sleep / wake",
    description: "Puts the Noyau machine to sleep (pauses containers) or wakes it. Primary profile only.",
    inputSchema: obj({ action: { type: "string", enum: ["sleep", "wake"] }, force: { type: "boolean" } }, ["action"]),
    annotations: { destructiveHint: true },
    scope: "full",
    async run(api, args) {
      return api("POST", `/api/system/power/${args.action}`, args.action === "sleep" ? { force: Boolean(args.force) } : {});
    },
  },
  {
    name: "say",
    title: "Speak",
    description: "Makes the Noyau machine say a sentence aloud (text-to-speech).",
    inputSchema: obj({ text: str("sentence") }, ["text"]),
    scope: "agents",
    async run(api, args) {
      return api("POST", "/api/voice/say", { text: String(args.text).slice(0, 500) });
    },
  },
  // The member's own Google account (Settings > Connections > Google). Writes return a pending approval to follow up.
  ...GOOGLE_TOOLS.map((tool) => ({
    name: `google_${tool.name}`,
    title: tool.name.replace("_", " "),
    description: tool.description,
    inputSchema: obj(...GOOGLE_TOOL_PARAMS[tool.name]),
    ...(tool.write ? {} : { annotations: { readOnlyHint: true, openWorldHint: true } }),
    scope: "agents",
    async run(api, args) {
      return api("POST", `/api/google/tools/${tool.name}`, { arguments: args });
    },
  })),
  {
    name: "google_approval_status",
    title: "Google approval status",
    description: "Follows a Google action waiting for the member's approval: pending, done (with its result), denied, failed or expired. wait: seconds to wait for a decision (max 50).",
    inputSchema: obj({ id: str("approval id returned by the Google tool"), wait: { type: "integer", minimum: 0, maximum: 50 } }, ["id"]),
    annotations: { readOnlyHint: true },
    scope: "agents",
    async run(api, args) {
      return api("GET", `/api/google/calls/${enc(args.id)}?wait=${Math.min(50, Math.max(0, Number(args.wait) || 0)) * 1000}`);
    },
  },
];

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });

// toolAllowed: a tool provided by a plugin disappears when the plugin is turned off for this account.
// pluginTools: third-party plugin tools (p_<id>__<tool>), run in their isolated process on behalf of the calling account.
export function createMcpService({ version, now = () => Date.now(), tools = TOOLS, toolAllowed = () => true, pluginTools = null } = {}) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  const allowed = (tool, scope) => apiTokenScopeAtLeast(scope, tool.scope || "read");
  const allowedScope = (scope, needed) => apiTokenScopeAtLeast(scope, needed);
  // MCP tools shared by the profile's runners (Blender, Unity…): absent if no runner is online.
  const runnerTools = async (api, scope) => {
    if (!allowedScope(scope, "agents")) return [];
    try { return (await api("GET", "/api/runners/mcp/tools"))?.tools || []; } catch { return []; }
  };

  async function handle(message, { api, callerName, scope = "full", admin = true, profileId = null }) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(message?.id, -32600, "Invalid Request");
    const isNotification = message.id === undefined;
    const { id, method } = message;
    let params = message.params ?? {};
    if (isNotification) return null;
    switch (method) {
      case "initialize": {
        const requested = params.protocolVersion;
        return rpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "noyau", title: "Noyau", version },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return rpcResult(id, {});
      case "tools/list": {
        const own = tools.filter((tool) => allowed(tool, scope) && toolAllowed(tool.name, { admin })).map(({ run: _run, scope: _scope, ...tool }) => tool);
        const extra = pluginTools && allowedScope(scope, "agents") ? pluginTools.mcpTools({ admin }).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) : [];
        return rpcResult(id, { tools: [...own, ...extra, ...(await runnerTools(api, scope))] });
      }
      case "tools/call": {
        // A former built-in tool now brought by a catalogue plugin keeps answering under its old name (TODO remove after store review 0.285).
        const alias = !byName.has(params.name) && pluginTools?.toolAlias?.(String(params.name || ""));
        if (alias) params = { ...params, name: alias };
        const tool = byName.get(params.name);
        if (!tool && pluginTools && /^p_[a-z0-9_]+__/.test(String(params.name || ""))) {
          if (!allowedScope(scope, "agents")) return rpcResult(id, { content: [{ type: "text", text: "This token lacks the scope required for this tool." }], isError: true });
          try {
            const reply = await pluginTools.callTool(params.name, params.arguments || {}, { profileId, admin });
            if (!reply) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
            const data = reply.result;
            return rpcResult(id, { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }], ...(data && typeof data === "object" && !Array.isArray(data) ? { structuredContent: data } : {}) });
          } catch (error) {
            return rpcResult(id, { content: [{ type: "text", text: error.message || String(error) }], isError: true });
          }
        }
        if (!tool && String(params.name || "").includes("__") && allowedScope(scope, "agents")) {
          try {
            return rpcResult(id, await api("POST", "/api/runners/mcp/call", { name: params.name, arguments: params.arguments || {} }));
          } catch (error) {
            return rpcResult(id, { content: [{ type: "text", text: error.message || String(error) }], isError: true });
          }
        }
        if (!tool || !toolAllowed(tool.name, { admin })) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
        if (!allowed(tool, scope)) return rpcResult(id, { content: [{ type: "text", text: "This token lacks the scope required for this tool." }], isError: true });
        try {
          const data = await tool.run(api, params.arguments || {}, { callerName, now });
          const structured = Array.isArray(data) ? { items: data } : data ?? {};
          return rpcResult(id, { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: structured });
        } catch (error) {
          return rpcResult(id, { content: [{ type: "text", text: error.message || String(error) }], isError: true });
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  return { handle };
}

// Express handler. `apiFor(request)` returns `(method, path, body) => Promise<json>` bound to the caller's credentials.
export function mcpRoute({ service, apiFor, allowedOrigins = () => [], isAdmin = () => true }) {
  return async (request, response) => {
    response.set("Cache-Control", "no-store");
    if (request.method !== "POST") return response.status(405).set("Allow", "POST").json(rpcError(null, -32000, "Method not allowed"));
    const origin = request.headers.origin;
    if (origin && !allowedOrigins(request).includes(origin)) return response.status(403).json(rpcError(null, -32000, "Origin refused"));
    const api = apiFor(request);
    const callerName = request.apiTokenName ? `MCP · ${request.apiTokenName}` : "MCP";
    const scope = request.apiTokenId ? request.apiTokenScope : "full";
    const body = request.body;
    const admin = isAdmin(request);
    const profileId = request.profile?.id || null;
    if (Array.isArray(body)) {
      const replies = (await Promise.all(body.map((message) => service.handle(message, { api, callerName, scope, admin, profileId })))).filter(Boolean);
      return replies.length ? response.json(replies) : response.status(202).end();
    }
    const reply = await service.handle(body, { api, callerName, scope, admin, profileId });
    if (!reply) return response.status(202).end();
    response.json(reply);
  };
}
