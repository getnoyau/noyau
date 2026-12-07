// SPDX-License-Identifier: AGPL-3.0-only
// Timon: $TIMON_HOME (default ~/.timon). timon.db (projects, triggers), agents/<name>/config.json + system-prompt.md,
// mcp/<id>.json, skills/<id>/SKILL.md. Sealed vault values, secrets.env and the master key are never read.
import path from "node:path";
import { REASONS, assistantOf, emptyBundle, isProjectFolder, mcpServer } from "./bundle.js";
import { cleanPath, isDir, isFile, listEntries, parseJsonColumn, readJson, readText, withSqlite } from "./files.js";
import { skillsIn } from "./skills.js";

const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const UPLOAD = /^\/api\/uploads\/projects\/([A-Za-z0-9-]+\.(?:png|jpe?g|webp|gif))$/i;

// Names only: values in secrets.env stay where they are.
export function envFileNames(text) {
  return String(text || "").split(/\r?\n/).map((line) => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]).filter(Boolean);
}

export function timonMcpServer(file) {
  const transport = file?.transport;
  if (!transport || typeof transport !== "object") return null;
  const name = file.name || file.id;
  if (transport.type === "stdio") {
    const env = transport.env && typeof transport.env === "object" ? Object.keys(transport.env) : [];
    const sealed = [...Object.keys(file.env_secrets || {}), ...Object.keys(file.args_secrets || {}).map((index) => `ARG_${index}`)];
    return mcpServer({ name, transport: "stdio", command: transport.command, args: (transport.args || []).map((arg) => (arg === "***" ? "" : arg)).filter(Boolean), envNames: env, secretNames: [...env, ...sealed.filter((n) => !n.startsWith("ARG_"))] });
  }
  if (transport.type === "http") {
    const headers = transport.headers && typeof transport.headers === "object" ? Object.keys(transport.headers) : [];
    return mcpServer({ name, transport: "http", url: transport.url, oauth: Boolean(transport.oauth), secretNames: [...headers, ...Object.keys(file.header_secrets || {})].map((h) => h.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase()) });
  }
  return null;
}

async function readAgents(root) {
  const agents = [];
  for (const entry of await listEntries(path.join(root, "agents"))) {
    if (!entry.isDirectory() || !AGENT_NAME.test(entry.name)) continue;
    const dir = path.join(root, "agents", entry.name);
    const config = await readJson(path.join(dir, "config.json"));
    if (!config || typeof config !== "object" || config.ephemeral) continue;
    const prompt = (await readText(path.join(dir, "system-prompt.md"), 64 * 1024)) || "";
    agents.push({ id: entry.name, config, prompt: prompt.trim() });
  }
  return agents;
}

export async function detectTimon({ home, env = {} }) {
  const root = cleanPath(env.TIMON_HOME, home) || path.join(home, ".timon");
  if (!(await isDir(root))) return null;
  const bundle = emptyBundle("timon", "Timon", root);

  const data = await withSqlite(path.join(root, "timon.db"), ({ tables, columns, all }) => {
    const have = tables();
    const out = { projects: [], triggers: [], vault: [], accounts: [] };
    if (have.has("projects")) {
      const cols = columns("projects");
      const select = ["slug", "name", ...["icon", "cwd", "status"].filter((col) => cols.has(col))].join(", ");
      out.projects = all(`SELECT ${select} FROM projects`);
    }
    if (have.has("triggers")) {
      const cols = columns("triggers");
      const select = ["id", "name", "source", "enabled", "config", "actions", ...["filter"].filter((col) => cols.has(col))].join(", ");
      out.triggers = all(`SELECT ${select} FROM triggers`);
    }
    if (have.has("secrets")) out.vault = all("SELECT name FROM secrets").map((row) => row.name);
    if (have.has("backend_accounts")) out.accounts = all("SELECT backend, name FROM backend_accounts");
    return out;
  }) || { projects: [], triggers: [], vault: [], accounts: [] };

  const projectPaths = new Map();
  for (const row of data.projects) {
    const dir = cleanPath(row.cwd, home);
    if (!isProjectFolder(dir, home) || !(await isDir(dir))) continue;
    projectPaths.set(row.slug, dir);
    const upload = UPLOAD.exec(String(row.icon || ""));
    const logo = upload ? path.join(root, "uploads", "projects", upload[1]) : null;
    bundle.projects.push({ key: dir, name: String(row.name || row.slug).slice(0, 80), path: dir, logo: logo && (await isFile(logo)) ? logo : null });
  }

  const agents = await readAgents(root);
  const agentById = new Map();
  for (const { id, config, prompt } of agents) {
    const assistant = assistantOf(config.backend);
    const projectPath = projectPaths.get(config.project) || null;
    const agent = { key: id, name: String(config.display_name || id).slice(0, 80), assistant, model: typeof config.model === "string" ? config.model.slice(0, 80) : null, cwd: cleanPath(config.cwd, home) || projectPath, projectPath, prompt: prompt || null, supervised: !/bypass|yolo|dangerous/i.test(String(config.permission_mode || "")) };
    agentById.set(id, agent);
    if (assistant) bundle.agents.push(agent);
    else bundle.notImported.push({ key: `agent:${id}`, label: agent.name, reason: REASONS.noMatch });
  }
  if (agents.length) bundle.notImported.push({ key: "history", label: "missions", reason: REASONS.history });

  for (const row of data.triggers) {
    const config = parseJsonColumn(row.config, {});
    const actions = parseJsonColumn(row.actions, []);
    const task = Array.isArray(actions) ? actions.find((action) => action?.type === "task" && action.prompt) : null;
    const label = String(row.name || row.id).slice(0, 80);
    const trigger = row.source === "schedule" && typeof config.cron === "string" && config.cron.trim().split(/\s+/).length === 5
      ? { type: "cron", cron: config.cron.trim() }
      : row.source === "webhook" ? { type: "webhook" } : null;
    if (!task || !trigger) {
      bundle.notImported.push({ key: `trigger:${row.id}`, label, reason: REASONS.noMatch });
      continue;
    }
    const agent = agentById.get(task.agent);
    bundle.automations.push({
      key: row.id, name: label, prompt: String(task.prompt), enabled: Boolean(row.enabled), trigger,
      webhook: trigger.type === "webhook" ? { filters: [], dedupKey: "", coalesce: null, signature: null } : null,
      destination: { projectPath: projectPaths.get(task.project) || agent?.projectPath || null, assistant: agent?.assistant || "claude", model: agent?.model || null, supervised: agent?.supervised !== false, worktree: false, mode: "new" },
    });
    if (trigger.type === "webhook") bundle.reconnect.push({ key: `webhook:${row.id}`, label, reason: "webhook" });
  }

  const servers = new Map();
  for (const entry of await listEntries(path.join(root, "mcp"))) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const file = await readJson(path.join(root, "mcp", entry.name));
    const server = file && timonMcpServer({ id: entry.name.slice(0, -5), ...file });
    if (server && !servers.has(server.key)) servers.set(server.key, server);
    else if (file && !server) bundle.notImported.push({ key: `mcp:${entry.name}`, label: file.name || entry.name, reason: REASONS.noMatch });
  }
  bundle.mcpServers = [...servers.values()];
  bundle.skills = await skillsIn(path.join(root, "skills"));

  const secretNames = new Set([...bundle.mcpServers.flatMap((server) => server.secretNames), ...data.vault, ...envFileNames(await readText(path.join(root, "secrets.env"), 256 * 1024))]);
  for (const name of secretNames) bundle.reconnect.push({ key: `env:${name}`, label: name, reason: REASONS.secret });
  for (const account of data.accounts) bundle.reconnect.push({ key: `login:${account.backend}:${account.name}`, label: `${account.backend} · ${account.name}`, reason: REASONS.signIn });
  if (await isFile(path.join(root, "global-instructions.md"))) bundle.notImported.push({ key: "global-instructions", label: "global-instructions.md", reason: REASONS.noMatch });
  if (await isDir(path.join(root, "plugins"))) bundle.notImported.push({ key: "plugins", label: "plugins/", reason: REASONS.noMatch });
  return bundle;
}
