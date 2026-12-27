// SPDX-License-Identifier: AGPL-3.0-only
// Import from other agent tools: detect their config on this machine, preview what would be created,
// then create only the selected new items. Running it twice creates nothing new (identity checks below).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasContent } from "./bundle.js";
import { detectClaudeCode } from "./claude-code.js";
import { detectCodex } from "./codex.js";
import { readText } from "./files.js";
import { detectT3Code } from "./t3code.js";
import { detectTimon } from "./timon.js";
import { skillTemplate } from "../skills-manager.js";

export const DETECTORS = [detectTimon, detectT3Code, detectClaudeCode, detectCodex];

export async function scanTools({ home = os.homedir(), env = process.env, detectors = DETECTORS } = {}) {
  const found = [];
  for (const detect of detectors) {
    try {
      const bundle = await detect({ home: path.resolve(home), env });
      if (bundle && hasContent(bundle)) found.push(bundle);
    } catch {}
  }
  return found;
}

const lower = (text) => String(text || "").trim().toLowerCase();
const mcpSignature = (server) => (server.transport === "http" ? `http|${server.url}` : `stdio|${server.command}|${(server.args || []).join(" ")}`);

// A skill renamed on import only differs by the name in its front matter.
const sameSkill = (left, right) => left !== undefined && left.replace(/^name:.*$/m, "").trim() === right.replace(/^name:.*$/m, "").trim();

// Existing Noyau state the preview compares against:
// { projects: [{ id, name, rootPath }], mcpServers: [...], skills: [{ name, text }], automations: [{ name, prompt }], agents: [{ name, cwd }] }
export function buildPreview(bundles, existing = {}) {
  const items = [];
  const byId = new Map();
  const add = (kind, bundle, entry, status, extra = {}) => {
    const id = `${kind}:${entry.key}`;
    const known = byId.get(id);
    if (known) {
      if (!known.sources.includes(bundle.label)) known.sources.push(bundle.label);
      if (kind === "mcpServers") known.data.projectPaths = known.data.projectPaths.length && entry.projectPaths.length ? [...new Set([...known.data.projectPaths, ...entry.projectPaths])] : [];
      return;
    }
    const item = { id, kind, tool: bundle.tool, sources: [bundle.label], name: entry.name, status, data: entry, ...extra };
    byId.set(id, item);
    items.push(item);
  };

  const projects = existing.projects || [];
  const projectPaths = new Set(projects.map((project) => path.resolve(String(project.rootPath || ""))));
  const projectNames = new Set(projects.map((project) => lower(project.name)));
  const servers = existing.mcpServers || [];
  const skills = new Map((existing.skills || []).map((skill) => [lower(skill.name), skill]));
  const automations = existing.automations || [];
  const agents = existing.agents || [];

  for (const bundle of bundles) {
    for (const project of bundle.projects) {
      const status = projectPaths.has(project.path) ? "exists" : projectNames.has(lower(project.name)) ? "conflict" : "new";
      add("projects", bundle, project, status, { detail: project.path });
    }
    for (const server of bundle.mcpServers) {
      // Identity is what runs, not the name: a server imported earlier under a new name still counts as present.
      const present = servers.some((item) => mcpSignature(item) === mcpSignature(server));
      const clash = servers.some((item) => lower(item.name) === lower(server.name)) || items.some((item) => item.kind === "mcpServers" && lower(item.name) === lower(server.name) && mcpSignature(item.data) !== mcpSignature(server));
      const status = present ? "exists" : clash ? "conflict" : "new";
      add("mcpServers", bundle, { ...server, key: `${lower(server.name)}|${mcpSignature(server)}` }, status, { detail: server.transport === "http" ? server.url : [server.command, ...server.args].join(" ").slice(0, 160) });
    }
    for (const skill of bundle.skills) {
      const same = skills.get(lower(skill.name));
      // A source that brings the whole text can tell the same skill from another one under its name.
      const status = skill.text === undefined ? (same ? "exists" : "new")
        : [...skills.values()].some((item) => (lower(item.name) === lower(skill.name) || lower(item.name).startsWith(`${lower(skill.name)}-`)) && sameSkill(item.text, skill.text)) ? "exists" : same ? "conflict" : "new";
      add("skills", bundle, { ...skill, key: skill.text === undefined ? lower(skill.name) : skill.key }, status, { detail: skill.description });
    }
    for (const automation of bundle.automations) {
      const present = automations.some((item) => String(item.prompt || "").trim() === automation.prompt.trim());
      const status = present ? "exists" : automations.some((item) => lower(item.name) === lower(automation.name)) ? "conflict" : "new";
      add("automations", bundle, { ...automation, key: `${bundle.tool}:${automation.key}` }, status, { detail: automation.trigger.type === "cron" ? automation.trigger.cron : automation.trigger.type });
    }
    for (const agent of bundle.agents) {
      let status = agents.some((item) => lower(item.name) === lower(agent.name) && (!agent.cwd || path.resolve(String(item.cwd || "")) === agent.cwd)) ? "exists" : "new";
      // With a role to compare, a namesake with another role is another agent.
      if (agent.description !== undefined) {
        const namesakes = agents.filter((item) => lower(item.name) === lower(agent.name) || lower(item.name).startsWith(`${lower(agent.name)} (`));
        status = namesakes.some((item) => !agent.description.trim() || String(item.description || "").trim() === agent.description.trim()) ? "exists"
          : namesakes.some((item) => lower(item.name) === lower(agent.name)) ? "conflict" : "new";
      }
      add("agents", bundle, { ...agent, key: `${bundle.tool}:${agent.key}` }, status, { detail: [agent.assistant, agent.model].filter(Boolean).join(" · ") });
    }
  }

  const tools = bundles.map((bundle) => ({
    tool: bundle.tool, label: bundle.label, root: bundle.root,
    counts: Object.fromEntries(["projects", "agents", "mcpServers", "skills", "automations"].map((kind) => [kind, bundle[kind].length])),
    reconnect: bundle.reconnect, notImported: bundle.notImported,
  }));
  // Agents start real engine sessions: proposed, never preselected. Conflicts need a deliberate choice too.
  for (const item of items) item.selected = item.status === "new" && item.kind !== "agents";
  return { tools, items };
}

const uniqueName = (name, taken, suffix) => {
  let candidate = `${name} (${suffix})`;
  for (let n = 2; taken(candidate); n += 1) candidate = `${name} (${suffix} ${n})`;
  return candidate;
};
const slugName = (name, taken, suffix) => {
  let candidate = `${name}-${suffix}`.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 64);
  for (let n = 2; taken(candidate); n += 1) candidate = `${name}-${suffix}-${n}`.slice(0, 64);
  return candidate;
};

// services: createProject({ name, rootPath, logoPath }) -> { id }, addMcpServer(input), createSkill({ name, content, files? }),
// createAutomation(input), createAgent(input), existing() -> same shape as buildPreview's.
/** A detected skill as it would be written: SKILL.md and its files, with the hidden ones it leaves behind. */
export async function skillSource(skill) {
  if (!skill.dir) return { content: skillTemplate({ name: skill.name, description: skill.description, body: skill.content }), files: [], hidden: [] };
  const content = await readText(path.join(skill.dir, "SKILL.md"), 256 * 1024);
  if (content === null) throw new Error("SKILL.md unreadable.");
  const hidden = (await fs.readdir(skill.dir, { recursive: true, withFileTypes: true }).catch(() => []))
    .filter((entry) => !entry.isDirectory() && entry.name !== ".DS_Store")
    .map((entry) => path.relative(skill.dir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .filter((file) => /(^|\/)\./.test(file));
  return { content, files: await skillFiles(skill.dir), hidden };
}

export async function applyImport(preview, selectedIds, services) {
  const wanted = new Set(selectedIds || []);
  const result = { created: [], skipped: [], failed: [] };
  const existing = await services.existing();
  const pathToProject = new Map((existing.projects || []).map((project) => [path.resolve(String(project.rootPath || "")), project.id]));
  const projectNames = new Set((existing.projects || []).map((project) => lower(project.name)));
  const record = (item, outcome, extra = {}) => result[outcome].push({ id: item.id, kind: item.kind, name: item.name, ...extra });
  const run = async (item, work) => {
    if (!wanted.has(item.id)) return;
    if (item.status === "exists") { record(item, "skipped", { reason: "exists" }); return; }
    try { record(item, "created", (await work()) || {}); } catch (error) { record(item, "failed", { error: String(error.message || error).slice(0, 200) }); }
  };
  const suffix = (item) => item.sources[0];
  const of = (kind) => preview.items.filter((item) => item.kind === kind);

  for (const item of of("projects")) {
    await run(item, async () => {
      if (pathToProject.has(item.data.path)) return { id: pathToProject.get(item.data.path), reused: true };
      const name = projectNames.has(lower(item.name)) ? uniqueName(item.name, (n) => projectNames.has(lower(n)), suffix(item)) : item.name;
      const created = await services.createProject({ name, rootPath: item.data.path, logoPath: item.data.logo || undefined });
      pathToProject.set(item.data.path, created.id);
      projectNames.add(lower(name));
      return { id: created.id, name };
    });
  }
  // Items tied to a folder get that folder's Noyau project, even when it existed before.
  const projectFor = (dir) => (dir ? pathToProject.get(dir) || null : null);

  const serverNames = new Set((existing.mcpServers || []).map((server) => lower(server.name)));
  for (const item of of("mcpServers")) {
    await run(item, async () => {
      const server = item.data;
      const name = serverNames.has(lower(server.name)) ? slugName(server.name, (n) => serverNames.has(lower(n)), item.tool) : server.name;
      const projectIds = server.projectPaths.map(projectFor).filter(Boolean);
      const created = await services.addMcpServer({
        name, transport: server.transport, command: server.command, args: server.args, url: server.url, oauth: server.oauth, envNames: server.envNames,
        enabled: server.enabled, scope: projectIds.length ? "projects" : "global", projectIds, source: item.tool,
      });
      serverNames.add(lower(name));
      return { id: created?.id, name };
    });
  }

  const skillNames = new Set((existing.skills || []).map((skill) => lower(skill.name)));
  for (const item of of("skills")) {
    await run(item, async () => {
      const skill = item.data;
      if (skill.text !== undefined) {
        const name = skillNames.has(lower(skill.name)) ? slugName(skill.name, (n) => skillNames.has(lower(n)), "imported") : skill.name;
        const content = name === skill.name ? skill.text : skill.text.replace(/^(---\r?\n(?:(?!---).*\r?\n)*?name:).*$/m, `$1 ${name}`);
        await services.createSkill({ name, content, files: skill.files });
        skillNames.add(lower(name));
        return { name };
      }
      // Already read and settled by the route when it asked about rights.
      if (skill.failure) throw new Error(skill.failure);
      const source = skill.prepared || await skillSource(skill);
      await services.createSkill({ name: skill.name, content: source.content, files: source.files });
      return { name: skill.name };
    });
  }

  const automationNames = new Set((existing.automations || []).map((task) => lower(task.name)));
  for (const item of of("automations")) {
    await run(item, async () => {
      const task = item.data;
      const name = automationNames.has(lower(task.name)) ? uniqueName(task.name, (n) => automationNames.has(lower(n)), suffix(item)).slice(0, 80) : task.name;
      const { projectPath, ...destination } = task.destination;
      const created = await services.createAutomation({
        name, prompt: task.prompt, enabled: false, trigger: task.trigger,
        destination: { ...destination, project: projectFor(projectPath) || task.projectId || null },
        ...(task.webhook ? { webhook: { filters: task.webhook.filters, dedupKey: task.webhook.dedupKey, coalesce: task.webhook.coalesce, signature: task.webhook.signature ? { ...task.webhook.signature, required: true } : { required: false } } } : {}),
      });
      automationNames.add(lower(name));
      return { id: created?.id, name, wasEnabled: task.enabled };
    });
  }

  const agentNames = new Set((existing.agents || []).map((agent) => lower(agent.name)));
  for (const item of of("agents")) {
    await run(item, async () => {
      const agent = item.data;
      const extra = agent.description === undefined ? {} : { description: agent.description, effort: agent.effort, skills: agent.skills };
      const name = agent.description !== undefined && agentNames.has(lower(agent.name)) ? uniqueName(agent.name, (n) => agentNames.has(lower(n)), "imported") : agent.name;
      const created = await services.createAgent({ name, assistant: agent.assistant, model: agent.model, projectId: projectFor(agent.projectPath) || agent.projectId || null, cwd: agent.cwd, prompt: agent.prompt, supervised: agent.supervised, ...extra });
      agentNames.add(lower(name));
      return { id: created?.id || null, ...(name === agent.name ? {} : { name }) };
    });
  }
  return result;
}

// Copies a skill folder's other files next to SKILL.md (scripts, references), bounded and without links.
export async function skillFiles(dir, { maxFiles = 50, maxBytes = 512 * 1024 } = {}) {
  const out = [];
  const walk = async (current, relative) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true }).catch(() => [])) {
      if (out.length >= maxFiles || entry.name.startsWith(".")) continue;
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full, rel);
      else if (entry.isFile() && rel !== "SKILL.md") {
        const stat = await fs.stat(full).catch(() => null);
        if (stat && stat.size <= maxBytes) out.push({ relative: rel, base64: (await fs.readFile(full)).toString("base64") });
      }
    }
  };
  await walk(dir, "");
  return out;
}
