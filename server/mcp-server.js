// SPDX-License-Identifier: AGPL-3.0-only
// Native MCP endpoint (Streamable HTTP, stateless JSON responses) for outside clients holding an API token.
// Every tool goes back through Noyau's own HTTP API with the caller's credentials, so a tool can never do
// more than the token's profile and scope allow; tools above the scope are not even listed.
import { apiTokenScopeAtLeast } from "./api-tokens.js";

export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = [
  "Noyau est le centre de contrôle local de l'utilisateur : agents IA (Claude, Codex) dans tmux, projets, tâches, calendrier, machine.",
  "Commence par overview pour un état global. Un fil = un agent ; il se cible par nom, alias ou id (correspondance floue).",
  "Pour faire travailler un agent : thread_launch ou thread_send, puis thread_wait avec la valeur after rendue.",
  "Les références de tâches courtes (*XXXX) et les ids complets sont acceptés partout.",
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
  if (!match) throw new Error(`Projet introuvable : ${project}`);
  return match.id;
}

async function resolveTodoId(api, idOrRef) {
  const value = String(idOrRef || "").trim();
  if (!value.startsWith("*")) return value;
  const { todos = [] } = await api("GET", "/api/todos");
  const matches = todos.filter((todo) => reference(todo.id) === value.toUpperCase());
  if (matches.length !== 1) throw new Error(matches.length ? `Référence ambiguë : ${value}` : `Tâche introuvable : ${value}`);
  return matches[0].id;
}

const str = (description) => ({ type: "string", description });
const obj = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const enc = encodeURIComponent;

export const TOOLS = [
  {
    name: "overview",
    title: "Vue d'ensemble",
    description: "État global en un appel : agents (état, projet), boîte de réception (questions/validations en attente), énergie et capteurs de la machine.",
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
          state: s.agentStatus?.state ?? null, label: s.agentStatus?.label ?? null, activityAt: s.activityAt ?? null,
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
    title: "Lister les tâches",
    description: "Tâches du profil. Filtres : status (open = todo+review), project (nom ou id), query (texte).",
    inputSchema: obj({
      status: { type: "string", enum: ["open", "todo", "review", "done", "all"], description: "défaut open" },
      project: str("nom ou id de projet"), query: str("texte recherché"),
      limit: { type: "integer", minimum: 1, maximum: 200, description: "défaut 50" },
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
    title: "Créer une tâche",
    description: "Ajoute une tâche. priority: high|medium|low ; dueDate ISO (AAAA-MM-JJ).",
    inputSchema: obj({
      text: str("intitulé"), project: str("nom ou id de projet"), dueDate: str("AAAA-MM-JJ"),
      priority: { type: "string", enum: ["high", "medium", "low"] }, assignee: str("agent ou personne"),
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
    title: "Modifier une tâche",
    description: "Change statut (todo|review|done), texte, priorité, échéance ou assignation d'une tâche (id ou *REF).",
    inputSchema: obj({
      id: str("id complet ou référence *XXXX"), status: { type: "string", enum: ["todo", "review", "done"] },
      text: str("nouveau texte"), priority: { type: ["string", "null"], enum: ["high", "medium", "low", null] },
      dueDate: { type: ["string", "null"], description: "AAAA-MM-JJ ou null" }, assignee: { type: ["string", "null"] },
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
    title: "Commenter une tâche",
    description: "Ajoute un commentaire de suivi à une tâche (id ou *REF).",
    inputSchema: obj({ id: str("id ou *XXXX"), text: str("commentaire") }, ["id", "text"]),
    scope: "agents",
    async run(api, args, ctx) {
      const id = await resolveTodoId(api, args.id);
      await api("POST", `/api/todos/${enc(id)}/comments`, { text: args.text, authorKind: "agent", author: ctx.callerName });
      return { ok: true, ref: reference(id) };
    },
  },
  {
    name: "projects_list",
    title: "Projets",
    description: "Projets du profil (id, nom, dossier).",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const { projects = [] } = await api("GET", "/api/projects");
      return projects.map((p) => ({ id: p.id, name: p.name, rootPath: p.rootPath ?? null, shared: Boolean(p.shared) }));
    },
  },
  {
    name: "thread_list",
    title: "Fils",
    description: "Fils (agents) du profil : id, nom, moteur, projet, état working|available|waiting|limited, supervised = demande l'autorisation avant d'agir.",
    inputSchema: obj({ project: str("nom ou id de projet (optionnel)") }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const query = args.project ? `?project=${enc(args.project)}` : "";
      const { threads = [] } = await api("GET", `/api/threads${query}`);
      return threads;
    },
  },
  {
    name: "thread_read",
    title: "Lire un fil",
    description: "Derniers messages, dernière réponse et état d'un fil (nom, alias ou id).",
    inputSchema: obj({ thread: str("nom, alias ou id du fil"), limit: { type: "integer", minimum: 1, maximum: 50, description: "défaut 15" } }, ["thread"]),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const data = await api("GET", `/api/threads/${enc(args.thread)}?limit=${args.limit || 15}`);
      return { ...data, messages: (data.messages || []).map((m) => ({ ...m, text: clip(m.text, 1200) })) };
    },
  },
  {
    name: "thread_launch",
    title: "Lancer un fil",
    description: "Lance un nouvel agent avec une consigne. Avec un jeton limité, le fil demande l'autorisation avant d'agir. Suivre ensuite avec thread_wait (after: 0).",
    inputSchema: obj({
      prompt: str("consigne initiale"), project: str("nom ou id de projet"), name: str("nom du fil"),
      assistant: { type: "string", enum: ["claude", "codex", "antigravity"] }, model: str("modèle optionnel"),
      worktree: { type: "boolean", description: "dossier git séparé sur une branche dédiée" },
    }, ["prompt"]),
    scope: "agents",
    async run(api, args) {
      const projectId = await resolveProjectId(api, args.project);
      return api("POST", "/api/threads", { prompt: args.prompt, project: projectId, name: args.name, assistant: args.assistant, model: args.model, worktree: args.worktree === true });
    },
  },
  {
    name: "thread_send",
    title: "Écrire dans un fil",
    description: "Envoie un message dans un fil existant (préfixé par la provenance). Renvoie after, à passer à thread_wait pour obtenir la réponse.",
    inputSchema: obj({ thread: str("nom, alias ou id"), message: str("message") }, ["thread", "message"]),
    scope: "agents",
    async run(api, args) {
      return api("POST", `/api/threads/${enc(args.thread)}/messages`, { message: args.message });
    },
  },
  {
    name: "thread_wait",
    title: "Attendre la réponse d'un fil",
    description: "Attend la fin du tour d'un fil et rend sa réponse. status : done, waiting (attend l'utilisateur), limited, stopped, timeout, idle.",
    inputSchema: obj({
      thread: str("nom, alias ou id"), after: { type: "integer", minimum: 0, description: "valeur after rendue par thread_send ou thread_launch" },
      timeoutSeconds: { type: "integer", minimum: 5, maximum: 600, description: "défaut 120" },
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
    title: "Arrêter un fil",
    description: "Arrête et supprime un fil (sa session). Irréversible pour la session en cours.",
    inputSchema: obj({ thread: str("nom, alias ou id") }, ["thread"]),
    annotations: { destructiveHint: true },
    scope: "agents",
    async run(api, args) {
      const data = await api("POST", `/api/threads/${enc(args.thread)}/stop`, {});
      return { stopped: Boolean(data.stopped), name: data.name ?? args.thread };
    },
  },
  {
    name: "inbox",
    title: "Boîte de réception",
    description: "Ce qui attend l'utilisateur : questions d'agents, plans à valider, limites atteintes, réponses.",
    inputSchema: obj(),
    annotations: { readOnlyHint: true },
    async run(api) {
      const { items = [] } = await api("GET", "/api/inbox");
      return items.map((item) => ({ kind: item.kind, agent: item.name, assistant: item.assistant, text: clip(item.text, 800), at: item.at ?? null, sessionId: item.sessionId }));
    },
  },
  {
    name: "calendar",
    title: "Calendrier",
    description: "Événements et tâches datées sur les N prochains jours (défaut 7).",
    inputSchema: obj({ days: { type: "integer", minimum: 1, maximum: 90 } }),
    annotations: { readOnlyHint: true },
    async run(api, args, ctx) {
      const { events = [], todos = [] } = await api("GET", "/api/calendar/events");
      const start = ctx.now() - 86400000 / 2;
      const end = ctx.now() + (args.days || 7) * 86400000;
      const inRange = (item) => { const t = Date.parse(item.start); return Number.isFinite(t) && t >= start && t <= end; };
      const pick = (item) => ({ title: item.title, start: item.start, end: item.end ?? null, allDay: Boolean(item.allDay), location: item.location ?? null, type: item.type ?? "event" });
      return [...events.filter(inRange), ...todos.filter(inRange)].map(pick).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    },
  },
  {
    name: "notes_search",
    title: "Chercher dans les notes du projet",
    description: "Notes Markdown des carnets de projet (les notes personnelles restent invisibles aux agents). query : mots, \"expression\", tag:x, -exclu. Sans query : les plus récentes.",
    inputSchema: obj({ project: str("nom ou id de projet"), query: str("recherche"), limit: { type: "integer", minimum: 1, maximum: 100, description: "défaut 20" } }),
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
    title: "Lire une note",
    description: "Contenu Markdown complet d'une note de projet (id venant de notes_search). updatedAt sert à note_write pour éviter d'écraser une modification.",
    inputSchema: obj({ id: str("id de la note") }, ["id"]),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const { note } = await api("GET", `/api/notes/${enc(args.id)}`);
      return { id: note.id, title: note.title, folder: note.folder, tags: note.tags, body: note.body, access: note.access, updatedAt: note.updatedAt, backlinks: note.backlinks };
    },
  },
  {
    name: "note_write",
    title: "Écrire une note de projet",
    description: "Sans id : crée une note dans le carnet du projet. Avec id : remplace le contenu ; mode append ajoute à la fin. Passer updatedAt (lu par note_read) refuse l'écriture si quelqu'un a modifié la note entre-temps. Liens internes : [texte](?session=ID), (?todo=ID), (?note=ID).",
    inputSchema: obj({
      id: str("note à modifier"), project: str("nom ou id de projet (création)"), title: str("titre"), body: str("Markdown"),
      mode: { type: "string", enum: ["replace", "append"], description: "défaut replace" }, tags: { type: "array", items: { type: "string" } }, folder: str("dossier, ex. Décisions/2026"),
      updatedAt: { type: "integer", description: "version lue" },
    }),
    scope: "agents",
    async run(api, args) {
      if (!args.id) {
        if (!args.project) throw new Error("Précisez le projet de la nouvelle note.");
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
    title: "Usage et coûts",
    description: "Jetons par modèle (entrée, sortie, écriture et lecture cache) et coût équivalent API en USD sur une période. cost = null : modèle sans prix connu. Les limites restantes sont dans overview.",
    inputSchema: obj({ period: { type: "string", enum: ["24h", "7d", "30d", "90d"], description: "défaut 7d" } }),
    annotations: { readOnlyHint: true },
    async run(api, args) {
      const data = await api("GET", `/api/usage?period=${args.period || "7d"}`);
      if (data.status !== "ok") return { status: data.status, note: "Premier calcul en cours, réessayer dans une minute." };
      return {
        period: data.period, totals: data.totals,
        models: data.models.map(({ provider, model, aliases, input, output, cacheWrite, cacheRead, messages, cost, priceSource }) => ({ provider, model, aliases, input, output, cacheWrite, cacheRead, messages, cost, priceSource })),
        unsplit: data.unsplit, days: data.days.map(({ day, cost, tokens }) => ({ day, cost, tokens })),
      };
    },
  },
  {
    name: "system_status",
    title: "Machine Noyau",
    description: "Ressources (CPU, RAM, GPU, disque, gros processus), capteurs et état d'énergie de la machine qui héberge Noyau.",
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
    title: "Veille / réveil",
    description: "Met la machine Noyau en veille (pause des conteneurs) ou la réveille. Profil principal uniquement.",
    inputSchema: obj({ action: { type: "string", enum: ["sleep", "wake"] }, force: { type: "boolean" } }, ["action"]),
    annotations: { destructiveHint: true },
    scope: "full",
    async run(api, args) {
      return api("POST", `/api/system/power/${args.action}`, args.action === "sleep" ? { force: Boolean(args.force) } : {});
    },
  },
  {
    name: "say",
    title: "Parler",
    description: "Fait dire une phrase à voix haute par la machine Noyau (synthèse vocale).",
    inputSchema: obj({ text: str("phrase") }, ["text"]),
    scope: "agents",
    async run(api, args) {
      return api("POST", "/api/voice/say", { text: String(args.text).slice(0, 500) });
    },
  },
];

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });

// toolAllowed : un outil apporté par un plugin disparaît quand le plugin est coupé pour ce compte.
// pluginTools : outils des plugins tiers (p_<id>__<outil>), exécutés dans leur processus isolé au nom du compte appelant.
export function createMcpService({ version, now = () => Date.now(), tools = TOOLS, toolAllowed = () => true, pluginTools = null } = {}) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  const allowed = (tool, scope) => apiTokenScopeAtLeast(scope, tool.scope || "read");
  const allowedScope = (scope, needed) => apiTokenScopeAtLeast(scope, needed);
  // Outils MCP partagés par les runners du profil (Blender, Unity…) : absents si aucun runner n'est en ligne.
  const runnerTools = async (api, scope) => {
    if (!allowedScope(scope, "agents")) return [];
    try { return (await api("GET", "/api/runners/mcp/tools"))?.tools || []; } catch { return []; }
  };

  async function handle(message, { api, callerName, scope = "full", admin = true, profileId = null }) {
    if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") return rpcError(message?.id, -32600, "Invalid Request");
    const isNotification = message.id === undefined;
    const { id, method, params = {} } = message;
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
        const tool = byName.get(params.name);
        if (!tool && pluginTools && /^p_[a-z0-9_]+__/.test(String(params.name || ""))) {
          if (!allowedScope(scope, "agents")) return rpcResult(id, { content: [{ type: "text", text: "Ce jeton n'a pas la portée nécessaire pour cet outil." }], isError: true });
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
        if (!allowed(tool, scope)) return rpcResult(id, { content: [{ type: "text", text: "Ce jeton n'a pas la portée nécessaire pour cet outil." }], isError: true });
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
    if (origin && !allowedOrigins(request).includes(origin)) return response.status(403).json(rpcError(null, -32000, "Origin refusée"));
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
