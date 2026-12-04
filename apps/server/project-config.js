// SPDX-License-Identifier: AGPL-3.0-only
// Versioned project configuration: noyau.json at the project root (t3.json read as a fallback, same keys).
// Resolution order: project setting → server setting → noyau.json → built-in default.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const CONFIG_FILES = ["noyau.json", "t3.json"];
const SCRIPT_ICONS = ["play", "test", "lint", "configure", "build", "debug"];
const SUBMODULE_MODES = ["recursive", "top-level", "none"];
const BRANCH_NAMING = ["prefix", "semantic"];
const MAX_SCRIPTS = 50;
const MAX_FILE_BYTES = 256 * 1024;

// Inherited fields, with their built-in default.
export const DEFAULTS = {
  defaultWorktree: false,
  branchPrefix: "agent/",
  branchNaming: "prefix",
  location: null,
  folderName: "{repo}-{slug}",
  submodules: "recursive",
  sparsePatternsPath: null,
  copyFiles: [],
  linkFiles: [],
  ignoreRepositories: [],
  autoPull: false,
};
const FIELDS = Object.keys(DEFAULTS);
// Machine-specific: never read from a versioned file.
const MACHINE_ONLY = new Set(["location"]);

const text = (value, max = 400) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);
const relPath = (value) => {
  const clean = text(value, 300);
  if (!clean || path.isAbsolute(clean) || clean.split(/[\\/]/).includes("..")) return null;
  return clean.replace(/\\/g, "/").replace(/\/+$/, "");
};
const relList = (value, max = 64) => (Array.isArray(value) ? [...new Set(value.map(relPath).filter(Boolean))].slice(0, max) : null);

export function slugify(value, max = 40) {
  return String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
}

export function normalizeScript(raw, index = 0, origin = "file") {
  if (!raw || typeof raw !== "object") return null;
  const name = text(raw.name, 80);
  const command = text(raw.command, 4000);
  if (!name || !command) return null;
  const id = slugify(raw.id || name) || `script-${index + 1}`;
  return {
    id,
    name,
    command,
    icon: SCRIPT_ICONS.includes(raw.icon) ? raw.icon : "play",
    runOnWorktreeCreate: raw.runOnWorktreeCreate === true,
    // T3: async is true by default (the agent starts without waiting).
    async: raw.async !== false,
    runOnSettle: raw.runOnSettle === true,
    stopOnSettle: raw.stopOnSettle === true,
    previewUrl: text(raw.previewUrl, 500),
    autoOpenPreview: raw.autoOpenPreview === true,
    cwd: relPath(raw.cwd),
    // Global keyboard shortcut (e.g. "mod+shift+t"): the equivalent of T3's script.<id>.run.
    shortcut: typeof raw.shortcut === "string" && /^((mod|ctrl|alt|shift|meta)\+){1,3}[a-z0-9]$/i.test(raw.shortcut.trim()) ? raw.shortcut.trim().toLowerCase() : null,
    env: raw.env && typeof raw.env === "object" && !Array.isArray(raw.env)
      ? Object.fromEntries(Object.entries(raw.env).filter(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && ["string", "number", "boolean"].includes(typeof value)).slice(0, 40).map(([key, value]) => [key, String(value).slice(0, 2000)]))
      : {},
    origin,
  };
}

function normalizeScripts(list, origin, errors) {
  if (list === undefined) return [];
  if (!Array.isArray(list)) { errors.push("scripts must be a list."); return []; }
  const out = [];
  const seen = new Set();
  list.slice(0, MAX_SCRIPTS).forEach((raw, index) => {
    const script = normalizeScript(raw, index, origin);
    if (!script) { errors.push(`scripts[${index}]: name and command are required.`); return; }
    let id = script.id;
    for (let n = 2; seen.has(id); n += 1) id = `${script.id}-${n}`;
    seen.add(id);
    out.push({ ...script, id });
  });
  if (list.length > MAX_SCRIPTS) errors.push(`At most ${MAX_SCRIPTS} scripts: extra entries are ignored.`);
  return out;
}

function normalizeLayout(raw, errors) {
  if (raw == null) return null;
  if (typeof raw !== "object") { errors.push("worktrees.layout must be an object { create, remove }."); return null; }
  const create = text(raw.create, 4000);
  if (!create) { errors.push("worktrees.layout.create is required."); return null; }
  return { create, remove: text(raw.remove, 4000) };
}

// Inherited fields read from an object (file, server or project setting); invalid values are ignored.
function pickFields(raw = {}, { errors = [], allowMachine = true } = {}) {
  const out = {};
  const set = (key, value) => { if (value !== null && value !== undefined) out[key] = value; };
  if (typeof raw.defaultWorktree === "boolean") out.defaultWorktree = raw.defaultWorktree;
  if (raw.branchPrefix !== undefined) {
    const prefix = typeof raw.branchPrefix === "string" ? raw.branchPrefix.trim() : null;
    if (prefix !== null && /^[A-Za-z0-9._/-]{0,40}$/.test(prefix) && !prefix.includes("..") && !prefix.startsWith("/")) out.branchPrefix = prefix;
    else errors.push("Invalid branchPrefix (letters, digits, . _ - /).");
  }
  if (raw.branchNaming !== undefined) { if (BRANCH_NAMING.includes(raw.branchNaming)) out.branchNaming = raw.branchNaming; else errors.push(`branchNaming : ${BRANCH_NAMING.join(", ")}.`); }
  if (raw.folderName !== undefined) {
    const name = text(raw.folderName, 80);
    if (name && name.includes("{slug}") && !/[\\/]/.test(name)) out.folderName = name; else errors.push("folderName doit contenir {slug}, sans / ni \\.");
  }
  if (raw.submodules !== undefined) { if (SUBMODULE_MODES.includes(raw.submodules)) out.submodules = raw.submodules; else errors.push(`submodules : ${SUBMODULE_MODES.join(", ")}.`); }
  if (raw.sparsePatternsPath === null) out.sparsePatternsPath = null;
  else if (raw.sparsePatternsPath !== undefined) { const value = relPath(raw.sparsePatternsPath); if (value) out.sparsePatternsPath = value; else errors.push("sparsePatternsPath must be a path relative to the repository."); }
  for (const key of ["copyFiles", "linkFiles", "ignoreRepositories"]) if (raw[key] !== undefined) set(key, relList(raw[key]));
  if (typeof raw.autoPull === "boolean") out.autoPull = raw.autoPull;
  if (allowMachine && raw.location !== undefined) {
    const location = raw.location === null ? null : text(raw.location, 500);
    if (location === null || path.isAbsolute(location) || location.startsWith("~")) out.location = location;
    else errors.push("location must be an absolute path or start with ~.");
  }
  return out;
}

// Accepts the Noyau form ({ worktrees: {...} }) and T3's flat keys (worktreeSubmodules, defaultThreadEnvMode…).
export function parseConfigFile(source, { name = "noyau.json" } = {}) {
  const errors = [];
  let raw;
  try { raw = JSON.parse(source); } catch (error) { return { config: emptyFileConfig(), errors: [`${name}: invalid JSON (${error.message}).`] }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { config: emptyFileConfig(), errors: [`${name} : objet JSON attendu.`] };
  const worktrees = raw.worktrees && typeof raw.worktrees === "object" ? raw.worktrees : {};
  const flat = {
    defaultWorktree: typeof raw.defaultWorktree === "boolean" ? raw.defaultWorktree : raw.defaultThreadEnvMode === "worktree" ? true : raw.defaultThreadEnvMode === "local" ? false : undefined,
    submodules: worktrees.submodules ?? raw.worktreeSubmodules,
    sparsePatternsPath: worktrees.sparsePatternsPath ?? raw.worktreeSparsePatternsPath,
    ignoreRepositories: raw.repositories?.ignore ?? raw.ignoreRepositories,
    autoPull: raw.autoPull,
    branchPrefix: worktrees.branchPrefix,
    branchNaming: worktrees.branchNaming,
    folderName: worktrees.folderName,
    copyFiles: worktrees.copyFiles,
    linkFiles: worktrees.linkFiles,
  };
  if (worktrees.location !== undefined) errors.push("worktrees.location is machine-specific: configure it in project settings.");
  const fields = pickFields(Object.fromEntries(Object.entries(flat).filter(([, value]) => value !== undefined)), { errors, allowMachine: false });
  const include = relList(raw.repositories?.include) || [];
  return {
    config: {
      fields,
      icon: relPath(raw.icon ?? raw.iconPath),
      layout: normalizeLayout(worktrees.layout ?? raw.worktreeLayout, errors),
      includeRepositories: include,
      scripts: normalizeScripts(raw.scripts, "file", errors),
    },
    errors,
  };
}

const emptyFileConfig = () => ({ fields: {}, icon: null, layout: null, includeRepositories: [], scripts: [] });

export async function readConfigFile(root) {
  if (!root) return { file: null, name: null, config: emptyFileConfig(), errors: [] };
  for (const name of CONFIG_FILES) {
    const file = path.join(root, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) continue;
    if (stat.size > MAX_FILE_BYTES) return { file, name, config: emptyFileConfig(), errors: [`${name} exceeds ${MAX_FILE_BYTES / 1024} KB.`] };
    const parsed = parseConfigFile(await fs.readFile(file, "utf8"), { name });
    return { file, name, ...parsed };
  }
  return { file: null, name: null, config: emptyFileConfig(), errors: [] };
}

// Project or server settings: same fields, plus local scripts and external repositories.
export function normalizeOverrides(raw = {}, { project = true } = {}) {
  const errors = [];
  const fields = pickFields(raw.fields || {}, { errors, allowMachine: true });
  const out = { fields };
  if (project) {
    out.scripts = normalizeScripts(raw.scripts || [], "local", errors);
    out.externalRepositories = Array.isArray(raw.externalRepositories)
      ? [...new Set(raw.externalRepositories.map((value) => text(value, 500)).filter((value) => value && (path.isAbsolute(value) || value.startsWith("~"))))].slice(0, 128)
      : [];
  }
  return { value: out, errors };
}

export const expandHome = (value, home = os.homedir()) => (value && value.startsWith("~") ? path.join(home, value.slice(1)) : value);

export function resolveConfig({ file = emptyFileConfig(), server = {}, project = {} } = {}) {
  const tiers = [["project", project.fields || {}], ["server", server.fields || {}], ["file", file.fields || {}]];
  const effective = {};
  const sources = {};
  for (const key of FIELDS) {
    const hit = tiers.find(([tier, values]) => values[key] !== undefined && !(tier === "file" && MACHINE_ONLY.has(key)));
    effective[key] = hit ? hit[1][key] : DEFAULTS[key];
    sources[key] = hit ? hit[0] : "default";
  }
  // Scripts: those from the file, replaced or completed by the project's local scripts (same id = replacement).
  const local = project.scripts || [];
  const scripts = [...(file.scripts || []).filter((script) => !local.some((item) => item.id === script.id)), ...local];
  return {
    ...effective,
    sources,
    icon: file.icon || null,
    layout: file.layout || null,
    includeRepositories: file.includeRepositories || [],
    externalRepositories: project.externalRepositories || [],
    scripts,
  };
}

// Fingerprint of a command from a repository file: the approval lapses if the command changes.
export const commandHash = (command) => crypto.createHash("sha256").update(String(command)).digest("hex");

// What, coming from the file, would run without a user click and therefore must be approved.
export function approvalItems(config) {
  const items = [];
  if (config.layout?.create) items.push({ key: "layout.create", label: "worktrees.layout.create", command: config.layout.create });
  if (config.layout?.remove) items.push({ key: "layout.remove", label: "worktrees.layout.remove", command: config.layout.remove });
  for (const script of config.scripts) {
    if (script.origin !== "file" || !(script.runOnWorktreeCreate || script.runOnSettle)) continue;
    items.push({ key: `script.${script.id}`, label: script.name, command: script.command });
  }
  return items;
}

export function approvalState(config, approvals = {}) {
  return approvalItems(config).map((item) => ({ ...item, approved: approvals[item.key] === commandHash(item.command) }));
}

export const isApproved = (approvals, key, command) => Boolean(command) && approvals?.[key] === commandHash(command);

// Semantic prefix without a model: derived from the prompt, predictable and instant.
export function semanticPrefix(prompt = "") {
  const value = String(prompt).toLowerCase();
  if (/\b(fix|bug|corrige|corriger|répare|reparer|réparer|crash|erreur|régression)\b/.test(value)) return "fix/";
  if (/\b(refactor|refacto|nettoie|simplifie|restructure)\w*/.test(value)) return "refactor/";
  if (/\b(test|tests|couverture)\b/.test(value)) return "test/";
  if (/\b(doc|docs|documentation|readme)\b/.test(value)) return "docs/";
  if (/\b(perf|performance|accélère|lenteur|optimise)\w*/.test(value)) return "perf/";
  if (/\b(ci|build|dépendance|dependency|deps)\b/.test(value)) return "chore/";
  return "feat/";
}

export function branchName(config, slug, prompt) {
  const prefix = config.branchNaming === "semantic" ? semanticPrefix(prompt) : config.branchPrefix;
  return `${prefix}${slug}`;
}

export function folderName(config, { repo, slug, project }) {
  return config.folderName.replace(/\{repo\}/g, slugify(repo, 40) || "repo").replace(/\{project\}/g, slugify(project, 40) || "projet").replace(/\{slug\}/g, slug);
}

// Skeleton proposed when the project has no noyau.json yet.
export function starterConfig({ packageJson = null } = {}) {
  const scripts = [];
  const pkgScripts = packageJson?.scripts || {};
  const dev = ["dev", "start", "serve"].find((name) => pkgScripts[name]);
  if (dev) scripts.push({ name: "Dev", command: `npm run ${dev}`, icon: "play", previewUrl: "http://localhost:{port}", autoOpenPreview: true, stopOnSettle: true });
  if (pkgScripts.test) scripts.push({ name: "Tests", command: "npm test", icon: "test" });
  if (pkgScripts.lint) scripts.push({ name: "Lint", command: "npm run lint", icon: "lint" });
  return {
    $schema: "https://noyau.dev/schema/noyau.json",
    defaultWorktree: true,
    worktrees: { branchPrefix: "agent/", submodules: "recursive", copyFiles: [".env"], linkFiles: packageJson ? ["node_modules"] : [] },
    autoPull: false,
    scripts,
  };
}
