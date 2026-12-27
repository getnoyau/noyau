// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Export of chosen agents, skills and automations as one file, and import of such a file through the tool import.
import fs from "node:fs/promises";
import path from "node:path";
import { applyImport, buildPreview } from "../tool-import/index.js";
import { emptyBundle } from "../tool-import/bundle.js";
import { frontMatter } from "../tool-import/files.js";
import { SKILL_NAME, validRelative } from "../skills-manager.js";
import { safeSkill, safeSkillText } from "./skill-safety.js";
import { checkDocument, FORMAT, LIMITS, parseSystem, VERSION } from "./format.js";
import { scanFile, scanText } from "./scan.js";

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const lower = (value) => String(value || "").trim().toLowerCase();

/** A skill folder as the file carries it: real files only, a link is left behind. Null when there is no SKILL.md. */
export async function readSkill(dir) {
  const own = await fs.lstat(dir).catch(() => null);
  const main = await fs.lstat(path.join(dir, "SKILL.md")).catch(() => null);
  if (!own?.isDirectory() || !main?.isFile()) return null;
  if (main.size > LIMITS.skillText) throw fail(`The skill ${path.basename(dir)} is too large to export.`);
  const files = [];
  let bytes = main.size;
  const walk = async (current, relative) => {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full, rel);
      else if (entry.isFile() && rel !== "SKILL.md") {
        bytes += (await fs.stat(full)).size;
        if (files.length >= LIMITS.skillFiles || bytes > LIMITS.skillBytes) throw fail(`The skill ${path.basename(dir)} is too large to export.`);
        files.push({ path: validRelative(rel), base64: (await fs.readFile(full)).toString("base64") });
      }
    }
  };
  await walk(dir, "");
  return { name: path.basename(dir), content: await fs.readFile(path.join(dir, "SKILL.md"), "utf8"), files };
}

async function skillsOf(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !SKILL_NAME.test(entry.name)) continue;
    const skill = await readSkill(path.join(dir, entry.name));
    if (skill) out.push(skill);
  }
  return out;
}

/** Every text of an item cleaned, and what was found in it. */
function scrub(value, known, findings, where = "") {
  if (typeof value === "string") {
    const scanned = scanText(value, known);
    for (const finding of scanned.findings) findings.push({ ...finding, where });
    return scanned.text;
  }
  if (Array.isArray(value)) return value.map((item) => scrub(item, known, findings, where));
  if (!value || typeof value !== "object") return value;
  if (typeof value.base64 === "string") {
    const scanned = scanFile(value.base64, known);
    for (const finding of scanned.findings) findings.push({ ...finding, where: value.path });
    return { path: scrub(value.path, known, findings, value.path), base64: scanned.base64 };
  }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, scrub(item, known, findings, name === "content" ? "SKILL.md" : name)]));
}

/**
 * @param {{
 *   projects: (profileId: string) => { id: string, name: string }[],
 *   agents: (profileId: string) => any[], skills: (profileId: string) => Promise<{ id: string, name: string, label: string, dir: string }[]>,
 *   automations: (profileId: string) => any[], webhookSecrets: (profileId: string) => string[],
 *   mcpServers: () => { name: string }[], vaultEntries: (projectId: string) => Promise<string[]>,
 *   facts: (profileId: string, projectId: string) => Promise<any[]>, engines: () => Promise<{ id: string, models: string[], aliases?: string[] }[]>,
 *   existing: (profileId: string) => Promise<any>,
 *   createSkill: (input: any) => Promise<any>, createAutomation: (profileId: string, input: any) => Promise<any>,
 *   createAgent: (profileId: string, input: any) => Promise<{ id: string }>, createAgentSkill: (agentId: string, skill: any) => Promise<any>,
 *   createFact: (profileId: string, projectId: string, fact: any) => Promise<any>,
 * }} services
 */
export function createSystems(services, { now = () => new Date() } = {}) {
  const projectName = (profileId) => {
    const names = new Map(services.projects(profileId).map((project) => [project.id, project.name]));
    return (id) => (id && names.get(id)) || "";
  };
  const durable = (fact) => fact.visibility === "project" && !fact.expiresAt && fact.status === "current";

  /** What can go into a file, without any content yet. */
  async function items(profileId) {
    const nameOf = projectName(profileId);
    const projects = services.projects(profileId);
    const vault = [], facts = [];
    for (const project of projects) {
      for (const name of await services.vaultEntries(project.id)) vault.push({ id: `vault:${project.id}:${name}`, name, detail: project.name });
      for (const fact of (await services.facts(profileId, project.id)).filter(durable)) facts.push({ id: `fact:${project.id}:${fact.id}`, name: fact.text, detail: project.name });
    }
    return {
      agents: services.agents(profileId).map((agent) => ({ id: `agent:${agent.id}`, name: agent.name, detail: [nameOf(agent.projectId), agent.engine, agent.model].filter(Boolean).join(" · ") })),
      skills: (await services.skills(profileId)).map((skill) => ({ id: `skill:${skill.id}`, name: skill.name, detail: skill.label })),
      automations: services.automations(profileId).map((task) => ({ id: `automation:${task.id}`, name: task.name, detail: task.scheduleLabel || task.trigger.type })),
      mcpServers: services.mcpServers().map((server) => ({ id: `mcp:${server.name}`, name: server.name, detail: "" })),
      vaultEntries: vault,
      facts,
    };
  }

  /** The exact file the chosen ids would give, with what was found in each item. */
  async function build(profileId, ids) {
    const wanted = new Set(ids);
    const nameOf = projectName(profileId);
    const known = services.webhookSecrets(profileId);
    const findings = [];
    const doc = { format: FORMAT, version: VERSION, exportedAt: now().toISOString(), agents: [], skills: [], automations: [], connections: { mcpServers: [], vaultEntries: [] }, facts: [] };
    const take = (id, label, value) => {
      const found = [];
      const cleaned = scrub(value, known, found);
      findings.push(...found.map((finding) => ({ ...finding, id, name: label })));
      return cleaned;
    };
    for (const agent of services.agents(profileId)) {
      const id = `agent:${agent.id}`;
      if (!wanted.has(id)) continue;
      doc.agents.push(take(id, agent.name, {
        name: String(agent.name || "").slice(0, 60), description: String(agent.description || "").slice(0, LIMITS.description), engine: agent.engine || "", model: agent.model || "",
        effort: agent.effort || "", fullAccess: agent.fullAccess === true, project: nameOf(agent.projectId), skills: agent.skillsDir ? await skillsOf(agent.skillsDir) : [],
      }));
    }
    for (const entry of await services.skills(profileId)) {
      const id = `skill:${entry.id}`;
      if (!wanted.has(id)) continue;
      const skill = await readSkill(entry.dir);
      if (skill) doc.skills.push(take(id, entry.name, skill));
    }
    for (const task of services.automations(profileId)) {
      const id = `automation:${task.id}`;
      if (!wanted.has(id)) continue;
      const hook = task.webhook;
      const { destination } = task;
      doc.automations.push(take(id, task.name, {
        name: task.name, prompt: task.prompt, project: nameOf(destination.project), engine: destination.assistant || "", model: destination.model || "",
        mode: destination.mode, worktree: destination.worktree === true, fullAccess: destination.supervised === false,
        trigger: task.trigger,
        ...(task.trigger.type === "webhook" && hook ? { webhook: {
          filters: hook.filters, dedupKey: hook.dedupKey, coalesce: hook.coalesce,
          signature: hook.signature?.required ? { header: hook.signature.header, prefix: hook.signature.prefix, encoding: hook.signature.encoding } : null,
        } } : {}),
      }));
    }
    for (const server of services.mcpServers()) {
      const id = `mcp:${server.name}`;
      if (wanted.has(id)) doc.connections.mcpServers.push(...take(id, server.name, [server.name]));
    }
    for (const project of services.projects(profileId)) {
      for (const name of await services.vaultEntries(project.id)) {
        const id = `vault:${project.id}:${name}`;
        if (wanted.has(id)) doc.connections.vaultEntries.push(...take(id, name, [name]));
      }
      for (const fact of (await services.facts(profileId, project.id)).filter(durable)) {
        const id = `fact:${project.id}:${fact.id}`;
        if (wanted.has(id)) doc.facts.push(take(id, fact.text, { subject: fact.key, kind: fact.kind, text: fact.text, project: project.name }));
      }
    }
    // Checked like a file received: what this Noyau writes, any Noyau reads.
    const checked = checkDocument(doc);
    for (const group of [checked.agents, checked.automations, checked.facts]) for (const item of group) delete (/** @type {any} */ (item)).key;
    return { document: checked, findings, blocked: findings.some((finding) => finding.kind === "secret") };
  }

  async function exportFile(profileId, ids) {
    const built = await build(profileId, ids);
    if (built.blocked) throw fail("Something in the selection looks like a secret. Remove it or leave that item out.", 409);
    const raw = `${JSON.stringify(built.document, null, 2)}\n`;
    if (Buffer.byteLength(raw) > LIMITS.fileBytes) throw fail("This selection is too large for one file. Leave some items out.");
    return { raw, document: built.document };
  }

  const bundleOf = (doc) => ({
    ...emptyBundle("system", "system file", ""),
    agents: doc.agents.map((agent) => ({ key: agent.key, name: agent.name, assistant: agent.engine, model: agent.model || null, effort: agent.effort || null, description: agent.description, fullAccess: agent.fullAccess, project: agent.project, skills: agent.skills, refusedSkills: [], cwd: "", projectPath: null, prompt: null })),
    skills: doc.skills.map((skill, index) => ({ key: `${index}`, name: skill.name, description: String(frontMatter(skill.content).description || "").slice(0, 300), text: skill.content, files: skill.files, removed: skill.removed || [], refused: skill.refused === true })),
    automations: doc.automations.map((task) => ({
      key: task.key, name: task.name, prompt: task.prompt, removed: task.removed || [], trigger: task.trigger, webhook: task.webhook, enabled: false, fullAccess: task.fullAccess, project: task.project,
      // Always supervised: a file never grants more than that.
      destination: { mode: task.mode, assistant: task.engine || "claude", model: task.model || null, supervised: true, worktree: task.worktree },
    })),
  });

  /** The file with every skill and prompt as it will be written here: nothing in them grants a right. */
  function defused(doc) {
    const refused = [];
    const safe = (skill, owner) => {
      try { return safeSkill(skill); }
      catch (error) {
        if (error.code !== "system-skill") throw error;
        refused.push({ name: skill.name, owner, reason: error.message, skill });
        return null;
      }
    };
    return {
      refused,
      doc: {
        ...doc,
        skills: doc.skills.map((skill) => safe(skill, null) || { ...skill, refused: true }),
        agents: doc.agents.map((agent) => ({ ...agent, skills: agent.skills.map((skill) => safe(skill, agent.key)).filter(Boolean), refusedSkills: [] })),
        // A message that starts with "!" puts an agent's terminal in shell mode.
        automations: doc.automations.map((task) => {
          const prompt = task.prompt.replace(/^[\s!]*!\s*/, "");
          if (prompt !== task.prompt && !prompt.trim()) throw fail(`The automation ${task.name} is a shell command: this file cannot be imported.`);
          return prompt === task.prompt ? task : { ...task, prompt, removed: ["!"] };
        }),
      },
    };
  }
  // What is here already is compared in the same form, so a second import finds it.
  const comparable = (existing) => ({
    ...existing,
    skills: existing.skills.map((skill) => { try { return { ...skill, text: safeSkillText(skill.text, skill.name).text }; } catch { return skill; } }),
  });

  const factStatus = (doc, existing) => doc.facts.map((fact) => {
    const present = existing.some((item) => lower(item.text) === lower(fact.text));
    const taken = existing.some((item) => item.key === fact.subject);
    return { id: `facts:${fact.key}`, kind: "facts", name: fact.text, status: present ? "exists" : taken ? "conflict" : "new", data: fact, selected: false };
  });

  async function read(profileId, raw, projectId) {
    const { doc, refused } = defused(parseSystem(raw));
    const project = projectId ? services.projects(profileId).find((item) => item.id === projectId) : null;
    if (projectId && !project) throw fail("Project not found.", 404);
    const preview = buildPreview([bundleOf(doc)], comparable(await services.existing(profileId)));
    for (const item of preview.items) {
      if (item.kind === "agents") item.data.refusedSkills = refused.filter((entry) => entry.owner === item.data.key.replace(/^system:/, "")).map((entry) => entry.name);
      if (item.kind === "skills" && item.data.refused) Object.assign(item, { status: "refused", selected: false });
    }
    const facts = factStatus(doc, project ? await services.facts(profileId, project.id) : []);
    return { doc, preview, facts };
  }

  async function preview(profileId, raw, projectId) {
    const { doc, preview: found, facts } = await read(profileId, raw, projectId);
    const connected = new Set(services.mcpServers().map((server) => lower(server.name)));
    const vault = new Set((projectId ? await services.vaultEntries(projectId) : []).map(lower));
    return {
      exportedAt: doc.exportedAt,
      items: [...found.items.map(({ id, kind, name, status, data, selected }) => ({ id, kind, name, status, data, selected })), ...facts],
      connections: [
        ...doc.connections.mcpServers.map((name) => ({ kind: "mcpServer", name, present: connected.has(lower(name)) })),
        ...doc.connections.vaultEntries.map((name) => ({ kind: "vaultEntry", name, present: vault.has(lower(name)) })),
      ],
      projects: services.projects(profileId),
      engines: await services.engines(),
    };
  }

  /** `raw` is the file again: the preview is rebuilt from it, so the request only names items. */
  async function apply(profileId, raw, ids, { projectId = "", mapping = {} } = {}) {
    const { preview: found, facts } = await read(profileId, raw, projectId);
    const engines = new Map((await services.engines()).map((engine) => [engine.id, engine]));
    const chosen = (id, engine, model) => {
      const wish = mapping && Object.hasOwn(mapping, id) ? mapping[id] : null;
      const assistant = String(wish?.engine || engine || "");
      const asked = String((wish ? wish.model : model) || "");
      const known = engines.get(assistant);
      // An engine that lists no model takes any well-formed name.
      const usable = known && (known.models.length ? [...known.models, ...(known.aliases || [])].includes(asked) : /^[a-zA-Z0-9._:/\[\]-]{1,100}$/.test(asked));
      return { assistant, model: usable ? asked : null };
    };
    const available = (assistant) => { if (!engines.has(assistant)) throw fail(`The engine ${assistant || "(none)"} is not available here: choose another one.`); };
    for (const item of found.items) {
      item.data.projectId = projectId || null;
      if (item.kind === "agents") Object.assign(item.data, chosen(item.id, item.data.assistant, item.data.model));
      if (item.kind === "automations") Object.assign(item.data.destination, chosen(item.id, item.data.destination.assistant, item.data.destination.model));
    }
    found.items = found.items.filter((item) => item.status !== "refused");
    const result = await applyImport(found, ids, {
      existing: async () => comparable(await services.existing(profileId)),
      createProject: async () => { throw fail("A system file creates no project."); },
      addMcpServer: async () => { throw fail("A system file adds no connection."); },
      createSkill: (input) => services.createSkill(input),
      createAutomation: async (input) => { available(input.destination.assistant); return services.createAutomation(profileId, input); },
      createAgent: async ({ assistant, model, effort, name, description, projectId: project, skills }) => {
        available(assistant);
        const created = await services.createAgent(profileId, { name, assistant, model, effort, description, projectId: project });
        for (const skill of skills || []) await services.createAgentSkill(created.id, skill);
        return created;
      },
    });
    const wanted = new Set(ids);
    for (const item of facts.filter((fact) => wanted.has(fact.id))) {
      const record = { id: item.id, kind: "facts", name: item.name };
      if (item.status === "exists") { result.skipped.push({ ...record, reason: "exists" }); continue; }
      try {
        if (!projectId) throw fail("Choose a project for the facts.");
        const subjects = new Set((await services.facts(profileId, projectId)).map((fact) => fact.key));
        let subject = item.data.subject;
        for (let n = 1; subjects.has(subject); n += 1) subject = `${item.data.subject.slice(0, 48)}.imported${n > 1 ? `-${n}` : ""}`;
        await services.createFact(profileId, projectId, { key: subject, kind: item.data.kind, text: item.data.text });
        result.created.push(record);
      } catch (error) { result.failed.push({ ...record, error: String(error.message || error).slice(0, 200) }); }
    }
    return result;
  }

  return { items, build, exportFile, preview, apply };
}
