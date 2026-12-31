// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Restore: the chosen files are rebuilt and checked in a staging folder first; a plan then puts them in place, with
// what they replace set aside. State files are read once by the server, so the plan is applied while it is not running
// (at its next start, or by the command line).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createMapping, mapPathFields } from "../path-mapping.js";
import { isRepository } from "./capture.js";
import { backupError, CHUNK_BYTES } from "./format.js";
import { checkRepository, inside, safeEntry, safeRoot } from "./untrusted.js";

export { createMapping, mapPathFields };

const missing = (error) => { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; return null; };

const FOLDER_KEY = /^(cwd|runtime_workspace_roots|writable_roots)$/;
function mapFolders(value, map, key = "") {
  if (typeof value === "string") return FOLDER_KEY.test(key) ? map(value) : value;
  if (Array.isArray(value)) return value.map((item) => mapFolders(item, map, key));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, mapFolders(item, map, name)]));
}

/** An agent comes back asleep with its mission paused, an automation comes back off: a copy must not act twice. */
export function quietState(relative, value, now = new Date()) {
  if (relative === "sessions.json") {
    return Object.fromEntries(Object.entries(value).map(([id, entry]) => [id, {
      ...entry, hibernatedAt: entry.hibernatedAt || now.toISOString(),
      // Dropped by JSON: full autonomy on the screen is chosen again on the restored machine.
      screenUnattended: undefined,
      ...(entry.autonomy ? { autonomy: { ...entry.autonomy, paused: true } } : {}),
    }]));
  }
  if (relative === "automations.json") {
    const off = (item) => (Array.isArray(item) ? item.map(off)
      : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, key === "enabled" ? false : off(inner)])) : item);
    return off(value);
  }
  // What lets agents act on this computer without being asked one by one is chosen again on the restored machine.
  if (relative === "features.json" && value.computerControl) {
    const { enabled: _enabled, allAgents: _allAgents, defaultMode: _defaultMode, defaultUnattended: _defaultUnattended, ...computerControl } = value.computerControl;
    return { ...value, computerControl };
  }
  return value;
}

const isDataJson = (entry) => entry.r === "data" && entry.p.endsWith(".json") && ["core", "secrets", "conversations"].includes(entry.k);
const isEngineLog = (entry) => entry.p.endsWith(".jsonl") && entry.r === "home";

// Engines record which folders the person trusts, by path.
const isClaudeSettings = (entry) => entry.r === "home" && entry.p.endsWith(".claude.json");
const isCodexConfig = (entry) => entry.r === "home" && /(^|\/)\.?codex[^\n]*\/config\.toml$/.test(entry.p);

function transform(entry, buffer, map) {
  if (map.changes && isClaudeSettings(entry)) {
    try {
      const value = JSON.parse(buffer.toString("utf8"));
      if (value.projects) value.projects = Object.fromEntries(Object.entries(value.projects).map(([folder, item]) => [map(folder), item]));
      return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
    } catch { return buffer; }
  }
  if (map.changes && isCodexConfig(entry)) {
    return Buffer.from(buffer.toString("utf8").replace(/^(\[projects\.")([^"\\]+)("\]\s*)$/gm, (_, head, folder, tail) => `${head}${map(folder)}${tail}`));
  }
  if (isDataJson(entry)) {
    let value;
    try { value = JSON.parse(buffer.toString("utf8")); } catch { return buffer; }
    const next = quietState(entry.p, map.changes ? mapPathFields(value, map) : value);
    return Buffer.from(`${JSON.stringify(next, null, 2)}\n`);
  }
  if (map.changes && isEngineLog(entry)) {
    return Buffer.from(buffer.toString("utf8").split("\n").map((line) => {
      if (!line.includes("\"cwd\"")) return line;
      try {
        const value = JSON.parse(line);
        // Claude writes "cwd" on each line.
        if (typeof value.cwd === "string") value.cwd = map(value.cwd);
        // Codex keeps it in several records and asks which folder to use if one still names the old place. Messages and
        // tool calls (response_item) stay as written.
        if (value.payload && value.type !== "response_item") value.payload = mapFolders(value.payload, map);
        return JSON.stringify(value);
      } catch { return line; }
    }).join("\n"));
  }
  return buffer;
}

const needsTransform = (entry, map) => isDataJson(entry) || (map.changes && (isEngineLog(entry) || isClaudeSettings(entry) || isCodexConfig(entry)));

/** The folder an entry belongs to on this machine, or null when the backup may not write there. */
function rootOf(entry, manifest, target, map) {
  const [kind, id] = entry.r.split(":");
  if (kind === "data") return target.dataDir;
  if (kind === "home") return target.home;
  const record = kind === "project" ? manifest.projects.find((item) => item.id === id) : manifest.repos.find((item) => item.key === `git:${entry.r.slice(5)}`);
  const folder = record ? map(record.root) : null;
  return folder && safeRoot(folder, target) ? folder : null;
}

/** Where a file of the backup goes on this machine, or null when it cannot be placed safely. */
export function targetOf(entry, manifest, target, map) {
  const root = safeEntry(entry.r, entry.p) ? rootOf(entry, manifest, target, map) : null;
  if (!root) return null;
  const parts = entry.p.split("/");
  if (entry.r === "home") {
    const projects = parts.indexOf("projects");
    if (projects >= 0 && projects + 1 < parts.length && /claude/.test(entry.p)) parts[projects + 1] = map.slug(parts[projects + 1]);
    if (entry.p.startsWith(".gemini/tmp/") && parts[2]) {
      const project = manifest.projects.find((item) => crypto.createHash("sha256").update(item.root).digest("hex") === parts[2]);
      if (project) parts[2] = crypto.createHash("sha256").update(map(project.root)).digest("hex");
    }
  }
  return path.join(root, ...parts);
}

/**
 * A link is only brought back when it stays in its own folder and nothing else is written through it: neither this
 * restore nor a later write may leave that folder by following it.
 */
function refusedPaths(entries, manifest, target, map) {
  const placed = entries.map((entry) => ({ entry, to: targetOf(entry, manifest, target, map) }));
  const links = placed.filter(({ entry, to }) => to && entry.l !== undefined);
  const through = (file) => links.some((link) => file !== link.to && inside(file, link.to));
  const refused = new Set(placed.filter(({ to }) => to && through(to)).map(({ entry }) => entry));
  for (const { entry, to } of links) {
    // Followed one step at a time: "inner/.." is not where it reads once "inner" is itself a link.
    const text = map(String(entry.l));
    const steps = text.split("/").filter((step) => step && step !== ".");
    let goes = path.isAbsolute(text) ? path.sep : path.dirname(to);
    let chained = false;
    steps.forEach((step, index) => {
      goes = path.join(goes, step);
      if (index < steps.length - 1 && links.some((link) => link.to === goes)) chained = true;
    });
    if (chained || !inside(goes, rootOf(entry, manifest, target, map)) || through(goes)) refused.add(entry);
  }
  return refused;
}

const parsed = (buffer) => { try { return JSON.parse(buffer.toString("utf8")); } catch { return {}; } };

async function contentOf(repository, entry) {
  const parts = [];
  for (const id of entry.c) {
    const part = await repository.read(id, Boolean(entry.b));
    if (!part) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** The agents, projects and attachments the backup knows, to choose what to bring back. */
export async function describeSnapshot(repository, name) {
  const manifest = await repository.readSnapshot(name);
  const sessionsEntry = manifest.files.find((entry) => entry.r === "data" && entry.p === "sessions.json");
  const sessions = sessionsEntry ? parsed((await contentOf(repository, sessionsEntry)) || Buffer.from("{}")) : {};
  return {
    manifest,
    projects: manifest.projects.map(({ id, name: label }) => ({ id, name: label || id })),
    conversations: Object.entries(sessions).map(([id, entry]) => ({ id, name: entry.name || id, projectId: entry.projectId || null, assistant: entry.assistant || null })),
    sessions,
  };
}

const conversationMatch = (sessionId, session) => {
  // Claude is resumed from agentSessionId, Codex from threadId.
  const marks = [session.agentSessionId, session.threadId, session.conversationId, session.transcriptPath && path.basename(session.transcriptPath, ".jsonl")].filter((mark) => typeof mark === "string" && mark.length > 8);
  return (entry) => (entry.k === "attachments" && path.basename(entry.p).startsWith(`${sessionId}-`))
    || (entry.k === "conversations" && marks.some((mark) => entry.p.includes(mark)));
};

/**
 * The entries of a scope. Engine sign-ins only come back when asked: two machines renewing one of them can break both.
 * @param {any} described
 * @param {{ type: "all" | "project" | "conversation" | "file", id?: string, r?: string, p?: string }} scope
 * @param {{ signIns?: boolean, deleted?: boolean }} [options]
 */
export function selectEntries(described, scope, { signIns = false, deleted = false } = {}) {
  const { manifest, sessions } = described;
  // Attachments deleted since are only brought back on request.
  // Bundles are read by the repository step, never copied as files.
  const usable = manifest.files.filter((entry) => !entry.r.startsWith("git:") && (deleted || !entry.d) && (signIns || !(entry.r === "home" && entry.k === "secrets")));
  if (scope.type === "all") return { files: usable, repos: manifest.repos, merge: {} };
  if (scope.type === "file") {
    const files = manifest.files.filter((entry) => entry.r === scope.r && entry.p === scope.p);
    return { files, repos: [], merge: {} };
  }
  if (scope.type === "conversation") {
    const session = sessions[scope.id || ""];
    if (!session) throw backupError("not-found", "This conversation is not in this backup.", 404);
    return { files: usable.filter(conversationMatch(scope.id, session)), repos: [], merge: { "sessions.json": [scope.id] } };
  }
  const project = manifest.projects.find((item) => item.id === scope.id);
  if (!project) throw backupError("not-found", "This project is not in this backup.", 404);
  const ids = Object.keys(sessions).filter((id) => sessions[id].projectId === project.id);
  const matches = ids.map((id) => conversationMatch(id, sessions[id]));
  const files = usable.filter((entry) => entry.r === `project:${project.id}` || entry.r.startsWith(`repo:${project.id}:`)
    || (entry.r === "data" && (entry.p.startsWith(`project-files/${project.id}/`) || entry.p.startsWith(`project-memory/${project.id}/`)))
    || matches.some((match) => match(entry)));
  return { files, repos: manifest.repos.filter((repo) => repo.projectId === project.id), merge: { "projects.json": [project.id], "sessions.json": ids } };
}

async function localIds(repository, file, single) {
  const handle = await fs.open(file, "r");
  try {
    const ids = [];
    const buffer = Buffer.alloc(CHUNK_BYTES);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, ids.length * CHUNK_BYTES);
      if (!bytesRead) break;
      ids.push(repository.codec.id(buffer.subarray(0, bytesRead), single ? "single" : ""));
      if (bytesRead < CHUNK_BYTES) break;
    }
    return ids;
  } finally { await handle.close(); }
}

/** What a restore would add, replace or leave as it is. Nothing is written. */
export async function preview(repository, described, scope, target, options = {}) {
  const { manifest } = described;
  const map = createMapping(manifest.host, target);
  const chosen = selectEntries(described, scope, options);
  const result = { added: 0, replaced: 0, unchanged: 0, unavailable: [], bytes: 0, examples: { added: [], replaced: [] }, repositories: [] };
  const refused = refusedPaths(chosen.files, manifest, target, map);
  for (const entry of chosen.files) {
    const to = targetOf(entry, manifest, target, map);
    if (!to || refused.has(entry) || !entry.c.every((id) => repository.has(id, Boolean(entry.b)))) { result.unavailable.push(entry.p); continue; }
    const stat = await fs.lstat(to).catch(missing);
    let kind = "added";
    if (stat) {
      kind = "replaced";
      if (entry.l !== undefined) { if (stat.isSymbolicLink() && await fs.readlink(to) === map(entry.l)) kind = "unchanged"; }
      else if (stat.isFile() && !(map.changes && needsTransform(entry, map)) && stat.size === entry.s && (await localIds(repository, to, Boolean(entry.b))).join() === entry.c.join()) kind = "unchanged";
    }
    result[kind] += 1;
    if (kind !== "unchanged") { result.bytes += entry.s; if (result.examples[kind].length < 20) result.examples[kind].push(to); }
  }
  for (const repo of chosen.repos) {
    const root = map(repo.root);
    if (!safeRoot(root, target)) { result.unavailable.push(repo.root); continue; }
    result.repositories.push({ root, exists: await isRepository(root), remote: repo.remotes.origin || Object.values(repo.remotes)[0] || null });
  }
  // A backup without encryption holds the accounts without their passwords.
  result.passwordsRemoved = !manifest.choice.encrypted && chosen.files.some((entry) => entry.r === "data" && entry.p === "profiles.json");
  return result;
}

export const stagingDir = (dataDir) => path.join(dataDir, "backup", "restore");

/** Rebuilds the chosen files in the staging folder, verifies them and writes the plan. */
export async function stage(repository, described, scope, target, options = {}) {
  const { manifest } = described;
  const map = createMapping(manifest.host, target);
  const picked = selectEntries(described, scope, options);
  // Entries of the data folder that stay as they are on this machine, such as its certificate.
  const keep = options.keep || [];
  const chosen = { ...picked, files: picked.files.filter((entry) => !(entry.r === "data" && keep.includes(entry.p.split("/")[0]))) };
  const staging = stagingDir(target.dataDir);
  await cancelRestore(target.dataDir);
  await fs.mkdir(path.join(staging, "files"), { recursive: true, mode: 0o700 });
  const ops = [];
  const unavailable = [];
  let index = 0;
  const merged = new Set(Object.keys(chosen.merge));
  const files = [...chosen.files];
  // The records of a project or a conversation are merged into today's state, not swapped with the old files.
  for (const name of merged) {
    const entry = manifest.files.find((item) => item.r === "data" && item.p === name);
    if (entry) files.push({ ...entry, merge: chosen.merge[name] });
  }
  const refused = refusedPaths(files, manifest, target, map);
  for (const entry of files) {
    const to = targetOf(entry, manifest, target, map);
    if (!to || refused.has(entry)) { unavailable.push(entry.p); continue; }
    // A project's files stay inside its folder, also through links already on disk or checked out by Git.
    const base = /^(project|repo):/.test(entry.r) ? { base: rootOf(entry, manifest, target, map) } : {};
    if (entry.l !== undefined) { ops.push({ kind: "link", root: entry.r, rel: entry.p, target: to, link: map(entry.l), ...base }); continue; }
    const content = await contentOf(repository, entry);
    if (!content || content.length !== entry.s) { unavailable.push(entry.p); continue; }
    const staged = path.join("files", String(index++));
    await fs.writeFile(path.join(staging, staged), transform(entry, content, map), { mode: entry.o || 0o600 });
    ops.push({ kind: entry.merge ? "merge" : "write", root: entry.r, rel: entry.p, target: to, staged, mode: entry.o || 0o600, ...base, ...(entry.merge ? { keys: entry.merge } : {}) });
  }
  const repos = [];
  for (const repo of chosen.repos) {
    const mapped = { ...repo, root: map(repo.root), worktrees: repo.worktrees.map((tree) => ({ ...tree, path: map(tree.path) })) };
    try { checkRepository(mapped, target); } catch { unavailable.push(repo.root); continue; }
    let bundle = null;
    const entry = manifest.files.find((item) => item.r === repo.key && item.p === "bundle");
    if (entry) {
      const content = await contentOf(repository, entry);
      if (!content) { unavailable.push(repo.root); continue; }
      bundle = path.join("files", String(index++));
      await fs.writeFile(path.join(staging, bundle), content, { mode: 0o600 });
    }
    repos.push({ ...mapped, bundle });
  }
  // A full restore only sets aside what the backup can give back: an unencrypted one leaves today's keys in place.
  const categories = [...new Set(chosen.files.filter((entry) => entry.r === "data").map((entry) => entry.k))];
  const plan = { home: target.home, workspaceRoot: target.workspaceRoot, createdAt: new Date().toISOString(), snapshot: manifest.createdAt, full: scope.type === "all", categories, keep, scope, ops, repos, unavailable };
  await fs.writeFile(path.join(staging, "plan.json.part"), JSON.stringify(plan), { mode: 0o600 });
  await fs.rename(path.join(staging, "plan.json.part"), path.join(staging, "plan.json"));
  return { files: ops.length, repositories: repos.length, unavailable };
}

export const pendingRestore = (dataDir) => fs.readFile(path.join(stagingDir(dataDir), "plan.json"), "utf8").then(JSON.parse, () => null);
export const journalFile = (dataDir) => path.join(stagingDir(dataDir), "journal");

/** A restore already under way keeps its plan and journal: they are what puts today's files back. */
export async function cancelRestore(dataDir, { finished = false } = {}) {
  if (!finished && await pendingRestore(dataDir) && await fs.stat(journalFile(dataDir)).catch(missing)) throw backupError("restore-unfinished", "A restore stopped halfway: restart Noyau first.", 409);
  // The plan goes first: with it gone, a crash here cannot have the restore applied again without its journal.
  await fs.rm(path.join(stagingDir(dataDir), "plan.json"), { force: true });
  await fs.rm(stagingDir(dataDir), { recursive: true, force: true });
}
