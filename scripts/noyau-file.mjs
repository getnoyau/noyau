#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { print } from "./agent-cli.mjs";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { accessSync, constants as fsConstants, createReadStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lastDepositor, readFileDeliveries, recordFileDelivery } from "../apps/server/file-deliveries.js";
import { ProjectFilesService } from "../apps/server/project-files-service.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.resolve(process.env.NOYAU_DATA_DIR || path.join(root, ".data"));
const rootFilesDir = path.join(dataDir, "project-files");

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || "")).replace(/[/\\?%*:|"<>]/g, "_").trim();
  return base.slice(0, 150) || "fichier";
}

async function sameContent(first, second) {
  const [a, b] = await Promise.all([first, second].map((file) => fs.stat(file).catch(() => null)));
  if (!a || !b || a.size !== b.size) return false;
  const digest = async (file) => { const hash = crypto.createHash("sha256"); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest("hex"); };
  const [left, right] = await Promise.all([digest(first), digest(second)]);
  return left === right;
}

async function loadData() {
  const [projectsRaw, sessionsRaw] = await Promise.all([
    fs.readFile(path.join(dataDir, "projects.json"), "utf8").then(JSON.parse).catch(() => ({})),
    fs.readFile(path.join(dataDir, "sessions.json"), "utf8").then(JSON.parse).catch(() => ({})),
  ]);
  return { projects: projectsRaw, sessions: sessionsRaw };
}

async function resolveProject(targetIdentifier, { projects, sessions, cwd }) {
  const target = String(targetIdentifier || "").trim().toLowerCase();

  // 1. If an explicit identifier is supplied
  if (target) {
    // By exact ID
    if (projects[target]) {
      return { id: target, ...projects[target] };
    }
    // By exact name, case-insensitive
    for (const [id, p] of Object.entries(projects)) {
      if (String(p.name || "").trim().toLowerCase() === target) {
        return { id, ...p };
      }
    }
    // By substring in name or ID
    for (const [id, p] of Object.entries(projects)) {
      if (id.toLowerCase().includes(target) || String(p.name || "").toLowerCase().includes(target)) {
        return { id, ...p };
      }
    }
    throw new Error(`Project '${targetIdentifier}' not found. Available projects: ${Object.values(projects).map((p) => p.name).join(", ")}`);
  }

  // 2. Environment variable
  if (process.env.NOYAU_PROJECT_ID && projects[process.env.NOYAU_PROJECT_ID]) {
    return { id: process.env.NOYAU_PROJECT_ID, ...projects[process.env.NOYAU_PROJECT_ID] };
  }

  // 3. Project of the calling agent: takes priority over guessing by folder.
  const ownSession = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID];
  if (ownSession?.projectId && projects[ownSession.projectId]) {
    return { id: ownSession.projectId, ...projects[ownSession.projectId] };
  }

  // 4. Detection by active session or cwd
  const realCwd = path.resolve(cwd || process.cwd());
  const matchingSessions = Object.entries(sessions)
    .filter(([, s]) => s?.cwd && (realCwd === path.resolve(s.cwd) || realCwd.startsWith(`${path.resolve(s.cwd)}${path.sep}`)))
    .sort((a, b) => Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0));

  for (const [, s] of matchingSessions) {
    if (s.projectId && projects[s.projectId]) {
      return { id: s.projectId, ...projects[s.projectId] };
    }
  }

  // 5. Detection by matching the cwd folder name with a project name
  const cwdParts = realCwd.toLowerCase().split(path.sep);
  for (const [id, p] of Object.entries(projects)) {
    const pName = String(p.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (pName && cwdParts.some((part) => part.replace(/[^a-z0-9]/g, "").includes(pName))) {
      return { id, ...p };
    }
  }

  // 6. If only one project exists
  const allProjects = Object.entries(projects);
  if (allProjects.length === 1) {
    return { id: allProjects[0][0], ...allProjects[0][1] };
  }

  throw new Error(
    `Could not resolve a project from ${realCwd}. Specify a project name (e.g. atlas or orbit). Available projects: ${Object.values(projects).map((p) => p.name).join(", ")}`
  );
}

async function ensureProjectDir(projectId) {
  const dir = path.join(rootFilesDir, projectId);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}


// Sandboxed agents (non-admin accounts) see an empty .data: they go through the server API with their own token.
const apiBase = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
async function api(pathname, { method = "GET", body = null, raw = false } = {}) {
  const headers = { authorization: `Bearer ${process.env.NOYAU_AGENT_TOKEN}` };
  if (body && !(body instanceof FormData)) headers["content-type"] = "application/json";
  const response = await fetch(`${apiBase}${pathname}`, { method, headers, body: body && !(body instanceof FormData) ? JSON.stringify(body) : body });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Noyau: error ${response.status}`);
  }
  if (raw) return Buffer.from(await response.arrayBuffer());
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

async function loadRemoteData() {
  const [projectList, sessionList] = await Promise.all([api("/api/projects"), api("/api/sessions").catch(() => ({}))]);
  const projects = Object.fromEntries((projectList.projects || []).map((project) => [project.id, project]));
  const items = Array.isArray(sessionList) ? sessionList : sessionList.sessions || [];
  const sessions = Object.fromEntries(items.filter((item) => item?.id).map((item) => [item.id, item]));
  return { projects, sessions };
}

async function runRemote(command, { projects, sessions, cwd }) {
  const filesPath = (project, name = "") => `/api/projects/${encodeURIComponent(project.id)}/files${name ? `/${encodeURIComponent(name)}` : ""}`;
  if (["projects", "list-projects", "projets"].includes(command)) return print(Object.values(projects).map((p) => ({ id: p.id, name: p.name, shared: Boolean(p.shared) })));
  if (["list", "ls"].includes(command)) {
    const project = await resolveProject(args[1], { projects, sessions, cwd });
    const listing = await api(filesPath(project));
    const files = listing.files || [];
    return print({ project: project.name, projectId: project.id, count: files.length, files: files.map((file) => ({ ...file, url: filesPath(project, file.name) })), folders: listing.folders || [] });
  }
  if (["put", "add", "upload", "push", "deposer"].includes(command)) {
    const source = args[1];
    if (!source) throw new Error("Usage: node scripts/noyau-file.mjs put <source-path> [destination-name] [project] [--folder=<name>] [--replace]");
    const resolvedSource = path.resolve(cwd, source);
    const stat = await fs.stat(resolvedSource).catch(() => { throw new Error(`Source file not found: ${resolvedSource}`); });
    if (!stat.isFile()) throw new Error(`Not a regular file: ${resolvedSource}`);
    let destName = null;
    let project = null;
    if (args[2]) {
      try { project = await resolveProject(args[2], { projects, sessions, cwd }); }
      catch { destName = args[2]; if (args[3]) project = await resolveProject(args[3], { projects, sessions, cwd }); }
    }
    project ||= await resolveProject(null, { projects, sessions, cwd });
    const form = new FormData();
    if (folderOption) {
      await api(`${filesPath(project)}/folders`, { method: "POST", body: { name: folderOption } }).catch(() => {});
      form.append("folder", folderOption);
    }
    form.append("file", new Blob([await fs.readFile(resolvedSource)]), sanitizeFilename(destName || path.basename(resolvedSource)));
    const { file } = await api(filesPath(project), { method: "POST", body: form });
    return print({ success: true, action: "put", project: project.name, projectId: project.id, filename: file.name, ...(folderOption ? { folder: folderOption } : {}), size: stat.size, sizeFormatted: formatBytes(stat.size), url: filesPath(project, file.name), ...(process.argv.includes("--replace") ? { note: "--replace does not apply through the server API: put added a file and replaced none." } : {}), previewHint: `The file appears as an attachment to your reply. Mention '${file.name}' without directing the user to the Files section.` });
  }
  if (["get", "pull", "download", "recuperer"].includes(command)) {
    const filename = args[1];
    if (!filename) throw new Error("Usage: node scripts/noyau-file.mjs get <filename> [destination-path] [project]");
    let destPath = null;
    let project = null;
    if (args[2]) {
      try { project = await resolveProject(args[2], { projects, sessions, cwd }); }
      catch { destPath = args[2]; if (args[3]) project = await resolveProject(args[3], { projects, sessions, cwd }); }
    }
    project ||= await resolveProject(null, { projects, sessions, cwd });
    const safeName = sanitizeFilename(filename);
    const content = await api(filesPath(project, safeName), { raw: true });
    let finalDest = path.resolve(cwd, destPath || safeName);
    if ((await fs.stat(finalDest).catch(() => null))?.isDirectory()) finalDest = path.join(finalDest, safeName);
    await fs.writeFile(finalDest, content);
    return print({ success: true, action: "get", project: project.name, filename: safeName, sizeFormatted: formatBytes(content.length), downloadedTo: finalDest });
  }
  if (["delete", "rm", "supprimer"].includes(command)) {
    if (!args[1]) throw new Error("Usage: node scripts/noyau-file.mjs delete <filename> [project]");
    const project = await resolveProject(args[2], { projects, sessions, cwd });
    await api(filesPath(project, sanitizeFilename(args[1])), { method: "DELETE" });
    return print({ success: true, action: "delete", project: project.name, filename: sanitizeFilename(args[1]) });
  }
  if (["path", "dir", "dossier"].includes(command)) throw new Error("The shared directory is not accessible from the sandbox. Use put, get, list, or delete.");
  throw new Error(`Unknown command '${command}'. Available commands: list, put, get, delete, projects.`);
}

// Options --x / --x=value removed from the positional arguments (otherwise "--force" passed for a file name).
const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const folderOption = process.argv.map((arg) => /^--(?:folder|dossier)=(.+)$/.exec(arg)?.[1]).find(Boolean) || null;
const command = (args[0] || "list").toLowerCase();

const HELP = `Shared Files of a project.
  node scripts/noyau-file.mjs list [project]
  node scripts/noyau-file.mjs put <source-path> [destination-name] [project] [--folder=<name>] [--replace]
  node scripts/noyau-file.mjs get <filename> [destination-path] [project]
  node scripts/noyau-file.mjs delete <filename> [project]
  node scripts/noyau-file.mjs projects
Putting a file again updates it; a file another agent delivered is kept and yours gets another name.
--replace updates that file instead. It does not apply to an agent that goes through the server API
(sandboxed member or remote runner): there, put always adds a file.`;

if (command === "help" || process.argv.includes("--help")) {
  print(HELP);
  process.exit(0);
}

try {
  const cwd = path.resolve(process.cwd());
  // No readable data dir (remote runner, or the isolated agent user): go through the API with the agent token.
  const readable = (file) => { try { accessSync(file, fsConstants.R_OK); return true; } catch { return false; } };
  if (process.env.NOYAU_AGENT_TOKEN && !readable(path.join(dataDir, "projects.json"))) {
    await runRemote(command, { ...(await loadRemoteData()), cwd });
    process.exit(0);
  }
  const { projects, sessions } = await loadData();

  if (["projects", "list-projects", "projets"].includes(command)) {
    const list = Object.entries(projects).map(([id, p]) => ({
      id,
      name: p.name,
      shared: Boolean(p.shared),
      dir: path.join(rootFilesDir, id),
    }));
    print(list);
    process.exit(0);
  }

  if (["path", "dir", "dossier"].includes(command)) {
    const project = await resolveProject(args[1], { projects, sessions, cwd });
    const dir = await ensureProjectDir(project.id);
    print(dir);
    process.exit(0);
  }

  if (["list", "ls"].includes(command)) {
    const project = await resolveProject(args[1], { projects, sessions, cwd });
    const dir = await ensureProjectDir(project.id);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(dir, entry.name);
      try {
        const stat = await fs.stat(filePath);
        files.push({
          name: entry.name,
          size: stat.size,
          sizeFormatted: formatBytes(stat.size),
          updatedAt: stat.mtime.toISOString(),
          path: filePath,
          url: `/api/projects/${encodeURIComponent(project.id)}/files/${encodeURIComponent(entry.name)}`,
        });
      } catch {}
    }
    files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    print({
      project: project.name,
      projectId: project.id,
      directory: dir,
      count: files.length,
      files,
    });
    process.exit(0);
  }

  if (["put", "add", "upload", "push", "deposer"].includes(command)) {
    const sourceFilePath = args[1];
    if (!sourceFilePath) {
      throw new Error("Usage: node scripts/noyau-file.mjs put <source-path> [destination-name] [project] [--folder=<name>] [--replace]");
    }
    const resolvedSource = path.resolve(cwd, sourceFilePath);
    const stat = await fs.stat(resolvedSource).catch(() => {
      throw new Error(`Source file not found: ${resolvedSource}`);
    });
    if (!stat.isFile()) throw new Error(`Not a regular file: ${resolvedSource}`);

    const ext = path.extname(resolvedSource).toLowerCase();
    const isCode = [".js", ".jsx", ".ts", ".tsx", ".php", ".py", ".rb", ".go", ".rs", ".c", ".cpp", ".java", ".vue", ".svelte"].includes(ext);
    if (isCode && !process.argv.includes("--force")) {
      throw new Error(`Edit source code (${ext}) in the project's Git repository. Use --force only if the file was explicitly requested in Shared Files.`);
    }

    // Optional arguments: [destination-name] [project]
    let destName = null;
    let targetProject = null;
    if (args[2]) {
      // If args[2] matches a known project, then args[2] is the project
      try {
        const p = await resolveProject(args[2], { projects, sessions, cwd });
        targetProject = p;
      } catch {
        destName = args[2];
        if (args[3]) {
          targetProject = await resolveProject(args[3], { projects, sessions, cwd });
        }
      }
    }
    if (!targetProject) {
      targetProject = await resolveProject(null, { projects, sessions, cwd });
    }

    const service = new ProjectFilesService({ dataDir });
    const wanted = sanitizeFilename(destName || path.basename(resolvedSource));
    // Putting a file again updates it. Only a file another agent delivered is kept, unless --replace is given
    // or the content is the same: that shares it again, as a preview card, without a second copy.
    const senderId = process.env.NOYAU_SESSION_ID;
    const depositor = sessions[senderId]?.agentId || senderId;
    const replaceAny = process.argv.includes("--replace");
    let reshared = false;
    const mayReplace = async (name) => {
      if (replaceAny || !depositor) return true;
      const owner = await lastDepositor(dataDir, { projectId: targetProject.id, name });
      if (!owner || owner === depositor) return true;
      reshared = await sameContent(resolvedSource, path.join(rootFilesDir, targetProject.id, name));
      return reshared;
    };
    // This agent's file was already renamed for that reason: update that one instead of adding another.
    const renamed = depositor && !replaceAny && !(await mayReplace(wanted)) && (await readFileDeliveries(dataDir, depositor, { limit: Infinity, allowProject: (id) => id === targetProject.id })).findLast((entry) => entry.wanted === wanted)?.name;
    const { name: filename, path: targetPath } = await service.copyFile(targetProject.id, { originalname: renamed || wanted, source: resolvedSource, mayReplace });
    let folder = null;
    if (folderOption) {
      folder = await service.createFolder(targetProject.id, folderOption);
      await service.moveFile(targetProject.id, filename, folder);
    }
    if (depositor) await recordFileDelivery(dataDir, depositor, { projectId: targetProject.id, name: filename, ...(filename !== wanted ? { wanted } : {}), ...(reshared ? { reshared } : {}), size: stat.size, extension: path.extname(filename).toLowerCase(), at: new Date().toISOString() }).catch(() => {});

    print({
      success: true,
      action: "put",
      project: targetProject.name,
      projectId: targetProject.id,
      filename,
      ...(filename !== wanted ? { note: `'${wanted}' was delivered by another agent and was kept: this file is '${filename}'. Use --replace to update theirs instead.` } : {}),
      ...(folder ? { folder } : {}),
      size: stat.size,
      sizeFormatted: formatBytes(stat.size),
      savedTo: targetPath,
      url: `/api/projects/${encodeURIComponent(targetProject.id)}/files/${encodeURIComponent(filename)}`,
      previewHint: `The file appears as an attachment to your reply. Mention '${filename}' without directing the user to the Files section.`,
    });
    process.exit(0);
  }

  if (["get", "pull", "download", "recuperer"].includes(command)) {
    const filename = args[1];
    if (!filename) {
      throw new Error("Usage: node scripts/noyau-file.mjs get <filename> [destination-path] [project]");
    }
    let destPath = null;
    let targetProject = null;
    if (args[2]) {
      try {
        const p = await resolveProject(args[2], { projects, sessions, cwd });
        targetProject = p;
      } catch {
        destPath = args[2];
        if (args[3]) {
          targetProject = await resolveProject(args[3], { projects, sessions, cwd });
        }
      }
    }
    if (!targetProject) {
      targetProject = await resolveProject(null, { projects, sessions, cwd });
    }

    const dir = await ensureProjectDir(targetProject.id);
    const safeName = sanitizeFilename(filename);
    const sourcePath = path.join(dir, safeName);
    const stat = await fs.stat(sourcePath).catch(() => {
      throw new Error(`File '${filename}' not found in the shared directory for project ${targetProject.name}.`);
    });

    let finalDest = path.resolve(cwd, destPath || safeName);
    const destStat = await fs.stat(finalDest).catch(() => null);
    if (destStat?.isDirectory()) {
      finalDest = path.join(finalDest, safeName);
    }

    await fs.copyFile(sourcePath, finalDest);
    print({
      success: true,
      action: "get",
      project: targetProject.name,
      filename: safeName,
      sizeFormatted: formatBytes(stat.size),
      downloadedTo: finalDest,
    });
    process.exit(0);
  }

  if (["delete", "rm", "supprimer"].includes(command)) {
    const filename = args[1];
    if (!filename) throw new Error("Usage: node scripts/noyau-file.mjs delete <filename> [project]");
    const targetProject = await resolveProject(args[2], { projects, sessions, cwd });
    const dir = await ensureProjectDir(targetProject.id);
    const safeName = sanitizeFilename(filename);
    const target = path.join(dir, safeName);
    await fs.unlink(target).catch(() => {
      throw new Error(`File not found: ${safeName}`);
    });
    print({ success: true, action: "delete", project: targetProject.name, filename: safeName });
    process.exit(0);
  }

  throw new Error(`Unknown command '${command}'. Available commands: list, put, get, path, delete, projects.`);
} catch (error) {
  process.stderr.write(`Erreur: ${error.message}\n`);
  process.exit(1);
}
