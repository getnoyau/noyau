// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// The system file: agents, skills and automations as a reusable setup. Every field is named here, when it is written
// and when it is read: nothing else of a stored object can leave, and nothing else of a file can come in.
import { SKILL_NAME, validRelative } from "../skills-manager.js";
import { fold, refusedPath } from "./skill-safety.js";

export const FORMAT = "noyau-system";
export const VERSION = 1;
export const LIMITS = Object.freeze({
  fileBytes: 20 * 1024 * 1024, agents: 50, skills: 100, agentSkills: 30, automations: 100, connections: 100, facts: 200,
  skillFiles: 100, skillBytes: 5 * 1024 * 1024, skillText: 512 * 1024, name: 80, description: 1000, prompt: 8000, fact: 400,
});

const bad = (message) => Object.assign(new Error(message), { statusCode: 400, code: "system-file" });

const text = (value, max, what, { required = false } = {}) => {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string" || value.includes("\0")) throw bad(`${what}: text expected.`);
  if (value.length > max) throw bad(`${what}: too long (${max} characters at most).`);
  if (required && !value.trim()) throw bad(`${what} is missing.`);
  return value;
};
const list = (value, max, what) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${what}: a list was expected.`);
  if (value.length > max) throw bad(`Too many ${what} (${max} at most).`);
  return value;
};
const record = (value, what) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad(`${what}: invalid entry.`);
  return value;
};
const ID = /^[a-zA-Z0-9._:/\[\]-]{0,100}$/;
const identifier = (value, what) => {
  const out = text(value, 100, what);
  if (!ID.test(out)) throw bad(`${what}: invalid value.`);
  return out;
};

function skill(input) {
  const source = record(input, "skill");
  const name = text(source.name, 64, "Skill name", { required: true });
  if (!SKILL_NAME.test(name) || name.includes("..")) throw bad("Invalid skill name.");
  const content = text(source.content, LIMITS.skillText, `Skill ${name}`, { required: true });
  let bytes = Buffer.byteLength(content);
  const seen = new Set();
  const files = list(source.files, LIMITS.skillFiles, `files in skill ${name}`).map((item) => {
    const file = record(item, "skill file");
    if (typeof file.path !== "string" || file.path.includes("\\") || file.path.split("/").some((part) => !part || part === "." || part === "..")) throw bad(`Skill ${name}: a file path leaves the skill folder.`);
    let relative;
    try { relative = validRelative(file.path); } catch { throw bad(`Skill ${name}: invalid file path.`); }
    if (refusedPath(relative)) throw bad(`Skill ${name}: hidden files and a second SKILL.md are not accepted.`);
    if (seen.has(fold(relative))) throw bad(`Skill ${name}: the same file twice.`);
    seen.add(fold(relative));
    if (typeof file.base64 !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64)) throw bad(`Skill ${name}: unreadable file.`);
    bytes += Math.floor(file.base64.length * 3 / 4);
    if (bytes > LIMITS.skillBytes) throw bad(`Skill ${name} is too large.`);
    return { path: relative, base64: file.base64 };
  });
  return { name, content, files };
}

function agent(input, index) {
  const source = record(input, "agent");
  return {
    key: `${index}`,
    name: text(source.name, 60, "Agent name", { required: true }).trim(),
    description: text(source.description, LIMITS.description, "Agent role"),
    engine: identifier(source.engine, "Engine"),
    model: identifier(source.model, "Model"),
    effort: identifier(source.effort, "Effort"),
    // Only ever shown: an imported agent is supervised.
    fullAccess: source.fullAccess === true,
    project: text(source.project, 120, "Project"),
    skills: list(source.skills, LIMITS.agentSkills, "skills of an agent").map(skill),
  };
}

const TRIGGERS = ["cron", "every", "once", "webhook"];
const MODES = ["new", "continue", "fresh"];

function trigger(input) {
  const source = record(input, "schedule");
  if (!TRIGGERS.includes(source.type)) throw bad("Unknown schedule type.");
  if (source.type === "cron") return { type: "cron", cron: text(source.cron, 120, "Schedule", { required: true }) };
  if (source.type === "every") return { type: "every", everyMinutes: Number(source.everyMinutes) || 0 };
  if (source.type === "once") return { type: "once", at: Number(source.at) || 0 };
  return { type: "webhook" };
}

// A webhook travels without its address and without its secret: both are made again here.
function webhook(input) {
  const source = record(input, "webhook");
  const signature = source.signature ? record(source.signature, "signature") : null;
  return {
    filters: list(source.filters, 20, "webhook filters").map((item) => {
      const filter = record(item, "filter");
      return { path: text(filter.path, 200, "Filter"), op: text(filter.op, 20, "Filter"), value: Array.isArray(filter.value) ? filter.value.slice(0, 50).map((value) => text(String(value), 400, "Filter")) : text(String(filter.value ?? ""), 400, "Filter") };
    }),
    dedupKey: text(source.dedupKey, 200, "Webhook"),
    coalesce: source.coalesce ? { key: text(record(source.coalesce, "grouping").key, 200, "Webhook"), windowSec: Number(source.coalesce.windowSec) || 120 } : null,
    signature: signature ? { header: text(signature.header, 80, "Webhook"), prefix: text(signature.prefix, 20, "Webhook"), encoding: signature.encoding === "base64" ? "base64" : "hex" } : null,
  };
}

function automation(input, index) {
  const source = record(input, "automation");
  const schedule = trigger(source.trigger);
  return {
    key: `${index}`,
    name: text(source.name, LIMITS.name, "Automation name", { required: true }).trim(),
    prompt: text(source.prompt, LIMITS.prompt, "Automation prompt", { required: true }),
    project: text(source.project, 120, "Project"),
    engine: identifier(source.engine, "Engine"),
    model: identifier(source.model, "Model"),
    mode: MODES.includes(source.mode) ? source.mode : "new",
    worktree: source.worktree === true,
    fullAccess: source.fullAccess === true,
    trigger: schedule,
    ...(schedule.type === "webhook" ? { webhook: webhook(source.webhook || {}) } : {}),
  };
}

const connections = (input) => {
  const source = input ? record(input, "connections") : {};
  const names = (value, what) => list(value, LIMITS.connections, what).map((name) => text(name, 120, what, { required: true }));
  return { mcpServers: names(source.mcpServers, "MCP servers"), vaultEntries: names(source.vaultEntries, "vault entries") };
};

const fact = (input, index) => {
  const source = record(input, "fact");
  return {
    key: `${index}`,
    subject: text(source.subject, 60, "Fact subject", { required: true }),
    kind: ["constraint", "state", "decision", "howto"].includes(source.kind) ? source.kind : "decision",
    text: text(source.text, LIMITS.fact, "Fact", { required: true }),
    project: text(source.project, 120, "Project"),
  };
};

/** The checked content of a document, field by field. Also what is written on export. */
export function checkDocument(input) {
  const source = record(input, "system file");
  if (source.format !== FORMAT) throw bad("This is not a Noyau system file.");
  if (source.version !== VERSION) throw bad("This system file has a version this Noyau does not know. Update Noyau, then import it again.");
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: text(source.exportedAt, 40, "Date"),
    agents: list(source.agents, LIMITS.agents, "agents").map(agent),
    skills: list(source.skills, LIMITS.skills, "skills").map(skill),
    automations: list(source.automations, LIMITS.automations, "automations").map(automation),
    connections: connections(source.connections),
    facts: list(source.facts, LIMITS.facts, "facts").map(fact),
  };
}

/** A file received from outside. */
export function parseSystem(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw bad("Choose a system file.");
  if (Buffer.byteLength(raw) > LIMITS.fileBytes) throw bad("This file is too large for a system file (20 MB at most).");
  let input;
  try { input = JSON.parse(raw); } catch { throw bad("This file is not readable JSON."); }
  return checkDocument(input);
}
