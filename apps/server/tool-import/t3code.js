// SPDX-License-Identifier: AGPL-3.0-only
// T3 Code: $T3CODE_HOME (default ~/.t3)/userdata with statev2.sqlite (projects, threads, scheduled tasks) and settings.json.
// Secrets live in userdata/secrets/*.bin in clear: never opened, only reported as to reconnect.
import path from "node:path";
import { REASONS, assistantOf, emptyBundle, isProjectFolder, mcpServer } from "./bundle.js";
import { cleanPath, isDir, isFile, listEntries, parseJsonColumn, readJson, withSqlite } from "./files.js";

const pad = (value) => String(value).padStart(2, "0");

// T3 schedule_json -> Noyau trigger; null when Noyau cannot express it.
export function t3Trigger(schedule) {
  if (!schedule || typeof schedule !== "object") return null;
  if (schedule.type === "interval") {
    const minutes = Math.round(Number(schedule.everyMs) / 60_000);
    return Number.isFinite(minutes) && minutes >= 5 ? { type: "every", everyMinutes: minutes } : null;
  }
  if (schedule.type === "fixed_time") {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(schedule.timeOfDay || ""));
    if (!match) return null;
    const days = Array.isArray(schedule.weekdays) && schedule.weekdays.length ? [...new Set(schedule.weekdays.map(Number))].filter((d) => d >= 0 && d <= 6).sort().join(",") : "*";
    return { type: "cron", cron: `${Number(match[2])} ${Number(match[1])} * * ${days || "*"}` };
  }
  if (schedule.type === "once") {
    const at = Date.parse(schedule.runAt);
    return Number.isFinite(at) ? { type: "once", at } : null;
  }
  if (schedule.type === "webhook") return { type: "webhook" };
  return null;
}

const FILTER_OPS = { equals: "equals", notEquals: "not_equals", in: "in", exists: "exists" };
function t3Webhook(schedule) {
  const filters = (Array.isArray(schedule?.filters) ? schedule.filters : [])
    .filter((filter) => FILTER_OPS[filter?.op])
    .map((filter) => ({ path: filter.path, op: FILTER_OPS[filter.op], value: Array.isArray(filter.value) ? filter.value.join(",") : String(filter.value ?? "") }));
  const coalesce = schedule?.dedupe?.coalesceKey ? { key: schedule.dedupe.coalesceKey, windowSec: schedule.dedupe.coalesceWindowSeconds || 120 } : null;
  return { filters, dedupKey: schedule?.dedupe?.replayKey || "", coalesce, signature: schedule?.signature ? { header: schedule.signature.header, prefix: schedule.signature.prefix ?? "", encoding: schedule.signature.encoding } : null };
}

const modelOf = (selection) => {
  const instance = selection?.instanceId || selection?.provider || "";
  return { assistant: assistantOf(instance) || (instance === "claudeAgent" ? "claude" : null), model: typeof selection?.model === "string" ? selection.model.slice(0, 80) : null };
};

function transportServer(name, transport, projectPaths = [], enabled = true) {
  if (!transport || typeof transport !== "object") return null;
  const vars = transport.type === "http" ? transport.headers : transport.env;
  const names = (Array.isArray(vars) ? vars : []).map((item) => item?.name).filter(Boolean);
  const withValues = (Array.isArray(vars) ? vars : []).filter((item) => item?.value || item?.sensitive || item?.storedAs).map((item) => item.name);
  return mcpServer({ name, transport: transport.type === "http" ? "http" : "stdio", command: transport.command, args: transport.args, url: transport.url, oauth: Boolean(transport.oauth), envNames: transport.type === "http" ? [] : names, secretNames: withValues, projectPaths, enabled });
}

export async function detectT3Code({ home, env = {} }) {
  const base = cleanPath(env.T3CODE_HOME, home) || path.join(home, ".t3");
  const stateDir = path.join(base, "userdata");
  if (!(await isDir(stateDir))) return null;
  const bundle = emptyBundle("t3code", "T3 Code", stateDir);
  const dbFile = (await isFile(path.join(stateDir, "statev2.sqlite"))) ? path.join(stateDir, "statev2.sqlite") : path.join(stateDir, "state.sqlite");
  const settings = (await readJson(path.join(stateDir, "settings.json"))) || {};
  const projectPaths = new Map();

  const data = await withSqlite(dbFile, ({ tables, columns, all }) => {
    const out = { projects: [], threads: [], tasks: [] };
    const have = tables();
    if (have.has("projection_projects")) {
      const cols = columns("projection_projects");
      const extra = ["favicon_path", "archived_at"].filter((col) => cols.has(col)).join(", ");
      out.projects = all(`SELECT project_id, title, workspace_root${extra ? `, ${extra}` : ""} FROM projection_projects WHERE deleted_at IS NULL`);
    }
    if (have.has("orchestration_v2_projection_threads")) {
      out.threads = all("SELECT thread_id, project_id, title, payload_json FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 100")
        .map((row) => ({ id: row.thread_id, projectId: row.project_id, title: row.title, payload: parseJsonColumn(row.payload_json, {}) }));
    } else if (have.has("projection_threads")) {
      const cols = columns("projection_threads");
      const select = ["thread_id", "project_id", "title", "branch", "worktree_path", ...["model_selection_json", "runtime_mode"].filter((col) => cols.has(col))].join(", ");
      const archived = cols.has("archived_at") ? " AND archived_at IS NULL" : "";
      out.threads = all(`SELECT ${select} FROM projection_threads WHERE deleted_at IS NULL${archived} ORDER BY updated_at DESC LIMIT 100`)
        .map((row) => ({ id: row.thread_id, projectId: row.project_id, title: row.title, payload: { worktreePath: row.worktree_path, branch: row.branch, modelSelection: parseJsonColumn(row.model_selection_json), runtimeMode: row.runtime_mode } }));
    }
    if (have.has("scheduled_tasks")) {
      const cols = columns("scheduled_tasks");
      const select = ["task_id", "title", "prompt", "enabled", "schedule_json", "project_id", "model_selection_json", "runtime_mode", ...["workspace_strategy_json", "thread_mode"].filter((col) => cols.has(col))].join(", ");
      out.tasks = all(`SELECT ${select} FROM scheduled_tasks`);
    }
    return out;
  }) || { projects: [], threads: [], tasks: [] };

  for (const row of data.projects) {
    const dir = cleanPath(row.workspace_root, home);
    if (!isProjectFolder(dir, home) || !(await isDir(dir))) continue;
    projectPaths.set(row.project_id, dir);
    const logo = row.favicon_path ? path.resolve(dir, String(row.favicon_path)) : null;
    bundle.projects.push({ key: dir, name: String(row.title || path.basename(dir)).slice(0, 80), path: dir, logo: logo && (await isFile(logo)) ? logo : null });
  }

  for (const thread of data.threads) {
    const payload = thread.payload || {};
    const projectPath = projectPaths.get(thread.projectId) || null;
    const { assistant, model } = modelOf(payload.modelSelection);
    if (!assistant) {
      bundle.notImported.push({ key: `thread:${thread.id}`, label: String(thread.title || thread.id).slice(0, 80), reason: REASONS.noMatch });
      continue;
    }
    const cwd = cleanPath(payload.worktreePath, home) || projectPath;
    bundle.agents.push({ key: thread.id, name: String(thread.title || "T3 thread").slice(0, 80), assistant, model, cwd, projectPath, prompt: null, supervised: payload.runtimeMode !== "full-access" });
  }
  if (data.threads.length) bundle.notImported.push({ key: "history", label: `${data.threads.length} threads`, reason: REASONS.history });

  for (const task of data.tasks) {
    const schedule = parseJsonColumn(task.schedule_json, {});
    const trigger = t3Trigger(schedule);
    const label = String(task.title || task.task_id).slice(0, 80);
    if (!trigger || !String(task.prompt || "").trim()) {
      bundle.notImported.push({ key: `task:${task.task_id}`, label, reason: REASONS.noMatch });
      continue;
    }
    const { assistant, model } = modelOf(parseJsonColumn(task.model_selection_json, {}));
    const strategy = parseJsonColumn(task.workspace_strategy_json, {});
    bundle.automations.push({
      key: task.task_id, name: label, prompt: String(task.prompt), enabled: Boolean(task.enabled), trigger,
      webhook: trigger.type === "webhook" ? t3Webhook(schedule) : null,
      destination: { projectPath: projectPaths.get(task.project_id) || null, assistant: assistant || "claude", model, supervised: task.runtime_mode !== "full-access", worktree: strategy?.type === "worktree", mode: task.thread_mode === "continue" ? "continue" : "new" },
    });
    if (trigger.type === "webhook") bundle.reconnect.push({ key: `webhook:${task.task_id}`, label, reason: "webhook" });
  }

  const servers = new Map();
  for (const [name, cfg] of Object.entries(settings.mcpServers && typeof settings.mcpServers === "object" ? settings.mcpServers : {})) {
    const server = transportServer(name, cfg?.transport, [], cfg?.enabled !== false);
    if (server) servers.set(server.key, server);
  }
  for (const [projectId, overrides] of Object.entries(settings.projectSettingsOverrides && typeof settings.projectSettingsOverrides === "object" ? settings.projectSettingsOverrides : {})) {
    const dir = projectPaths.get(projectId);
    for (const [name, cfg] of Object.entries(overrides?.mcpServers && typeof overrides.mcpServers === "object" ? overrides.mcpServers : {})) {
      if (!dir || !cfg?.transport || servers.has(name)) continue;
      const server = transportServer(name, cfg.transport, [dir], cfg.enabled !== false);
      if (server) servers.set(server.key, server);
    }
  }
  bundle.mcpServers = [...servers.values()];

  for (const name of [...new Set(bundle.mcpServers.flatMap((server) => server.secretNames))]) bundle.reconnect.push({ key: `env:${name}`, label: name, reason: REASONS.secret });
  for (const [id, instance] of Object.entries(settings.providerInstances && typeof settings.providerInstances === "object" ? settings.providerInstances : {})) {
    for (const variable of Array.isArray(instance?.environment) ? instance.environment : []) {
      if (variable?.name && (variable.sensitive || variable.secret)) bundle.reconnect.push({ key: `provider:${id}:${variable.name}`, label: `${instance.displayName || id} · ${variable.name}`, reason: REASONS.secret });
    }
  }
  const secrets = (await listEntries(path.join(stateDir, "secrets"))).filter((entry) => entry.isFile()).length;
  if (secrets) bundle.reconnect.push({ key: "secrets", label: `secrets/ (${secrets})`, reason: REASONS.secret });
  if (await isFile(path.join(stateDir, "keybindings.json"))) bundle.notImported.push({ key: "keybindings", label: "keybindings.json", reason: REASONS.noMatch });
  if (settings.defaultModelSelection) bundle.notImported.push({ key: "defaultModel", label: `defaultModelSelection = ${modelOf(settings.defaultModelSelection).model || "?"}`, reason: REASONS.noMatch });
  return bundle;
}
