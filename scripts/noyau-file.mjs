#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import fs from "node:fs/promises";
import { accessSync, constants as fsConstants, createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordFileDelivery } from "../server/file-deliveries.js";
import { ProjectFilesService } from "../server/project-files-service.js";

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

async function loadData() {
  const [projectsRaw, sessionsRaw] = await Promise.all([
    fs.readFile(path.join(dataDir, "projects.json"), "utf8").then(JSON.parse).catch(() => ({})),
    fs.readFile(path.join(dataDir, "sessions.json"), "utf8").then(JSON.parse).catch(() => ({})),
  ]);
  return { projects: projectsRaw, sessions: sessionsRaw };
}

async function resolveProject(targetIdentifier, { projects, sessions, cwd }) {
  const target = String(targetIdentifier || "").trim().toLowerCase();

  // 1. Si identifiant explicite fourni
  if (target) {
    // Par ID exact
    if (projects[target]) {
      return { id: target, ...projects[target] };
    }
    // Par nom exact insensible à la casse
    for (const [id, p] of Object.entries(projects)) {
      if (String(p.name || "").trim().toLowerCase() === target) {
        return { id, ...p };
      }
    }
    // Par sous-chaîne dans nom ou ID
    for (const [id, p] of Object.entries(projects)) {
      if (id.toLowerCase().includes(target) || String(p.name || "").toLowerCase().includes(target)) {
        return { id, ...p };
      }
    }
    throw new Error(`Projet « ${targetIdentifier} » introuvable parmi : ${Object.values(projects).map((p) => p.name).join(", ")}`);
  }

  // 2. Variable d'environnement
  if (process.env.NOYAU_PROJECT_ID && projects[process.env.NOYAU_PROJECT_ID]) {
    return { id: process.env.NOYAU_PROJECT_ID, ...projects[process.env.NOYAU_PROJECT_ID] };
  }

  // 3. Projet de l'agent appelant: prioritaire sur la devinette par dossier.
  const ownSession = process.env.NOYAU_SESSION_ID && sessions[process.env.NOYAU_SESSION_ID];
  if (ownSession?.projectId && projects[ownSession.projectId]) {
    return { id: ownSession.projectId, ...projects[ownSession.projectId] };
  }

  // 4. Détection par session active ou cwd
  const realCwd = path.resolve(cwd || process.cwd());
  const matchingSessions = Object.entries(sessions)
    .filter(([, s]) => s?.cwd && (realCwd === path.resolve(s.cwd) || realCwd.startsWith(`${path.resolve(s.cwd)}${path.sep}`)))
    .sort((a, b) => Date.parse(b[1].agentStateUpdatedAt || 0) - Date.parse(a[1].agentStateUpdatedAt || 0));

  for (const [, s] of matchingSessions) {
    if (s.projectId && projects[s.projectId]) {
      return { id: s.projectId, ...projects[s.projectId] };
    }
  }

  // 5. Détection par correspondance du nom de dossier cwd avec un nom de projet
  const cwdParts = realCwd.toLowerCase().split(path.sep);
  for (const [id, p] of Object.entries(projects)) {
    const pName = String(p.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (pName && cwdParts.some((part) => part.replace(/[^a-z0-9]/g, "").includes(pName))) {
      return { id, ...p };
    }
  }

  // 6. Si un seul projet existe
  const allProjects = Object.entries(projects);
  if (allProjects.length === 1) {
    return { id: allProjects[0][0], ...allProjects[0][1] };
  }

  throw new Error(
    `Impossible de déterminer le projet depuis ${realCwd}. Spécifie le nom du projet (ex: atlas, orbit). Projets disponibles : ${Object.values(projects).map((p) => p.name).join(", ")}`
  );
}

async function ensureProjectDir(projectId) {
  const dir = path.join(rootFilesDir, projectId);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function print(data) {
  process.stdout.write(`${typeof data === "string" ? data : JSON.stringify(data, null, 2)}\n`);
}

// Sandboxed agents (non-admin accounts) see an empty .data: they go through the server API with their own token.
const apiBase = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";
async function api(pathname, { method = "GET", body = null, raw = false } = {}) {
  const headers = { authorization: `Bearer ${process.env.NOYAU_AGENT_TOKEN}` };
  if (body && !(body instanceof FormData)) headers["content-type"] = "application/json";
  const response = await fetch(`${apiBase}${pathname}`, { method, headers, body: body && !(body instanceof FormData) ? JSON.stringify(body) : body });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Noyau : erreur ${response.status}`);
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
    if (!source) throw new Error("Usage: node scripts/noyau-file.mjs put <chemin-source> [nom-destination] [projet] [--dossier=<nom>]");
    const resolvedSource = path.resolve(cwd, source);
    const stat = await fs.stat(resolvedSource).catch(() => { throw new Error(`Fichier source introuvable : ${resolvedSource}`); });
    if (!stat.isFile()) throw new Error(`Ce n'est pas un fichier régulier : ${resolvedSource}`);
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
    return print({ success: true, action: "put", project: project.name, projectId: project.id, filename: file.name, ...(folderOption ? { folder: folderOption } : {}), size: stat.size, sizeFormatted: formatBytes(stat.size), url: filesPath(project, file.name), previewHint: `Le fichier s'affiche en pièce jointe de ta réponse. Cite « ${file.name} » et ne renvoie pas vers la section Fichiers.` });
  }
  if (["get", "pull", "download", "recuperer"].includes(command)) {
    const filename = args[1];
    if (!filename) throw new Error("Usage: node scripts/noyau-file.mjs get <nom-fichier> [chemin-destination] [projet]");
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
    if (!args[1]) throw new Error("Usage: node scripts/noyau-file.mjs delete <nom-fichier> [projet]");
    const project = await resolveProject(args[2], { projects, sessions, cwd });
    await api(filesPath(project, sanitizeFilename(args[1])), { method: "DELETE" });
    return print({ success: true, action: "delete", project: project.name, filename: sanitizeFilename(args[1]) });
  }
  if (["path", "dir", "dossier"].includes(command)) throw new Error("Le dossier partagé n'est pas accessible depuis le bac à sable : utilise put, get, list ou delete.");
  throw new Error(`Commande inconnue : « ${command} ». Commandes valides : list, put, get, delete, projects.`);
}

// Options --x / --x=valeur retirées des arguments positionnels (sinon « --force » passait pour un nom de fichier).
const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const folderOption = process.argv.map((arg) => /^--(?:folder|dossier)=(.+)$/.exec(arg)?.[1]).find(Boolean) || null;
const command = (args[0] || "list").toLowerCase();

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
      throw new Error("Usage: node scripts/noyau-file.mjs put <chemin-source> [nom-destination] [projet] [--dossier=<nom>]");
    }
    const resolvedSource = path.resolve(cwd, sourceFilePath);
    const stat = await fs.stat(resolvedSource).catch(() => {
      throw new Error(`Fichier source introuvable : ${resolvedSource}`);
    });
    if (!stat.isFile()) throw new Error(`Ce n'est pas un fichier régulier : ${resolvedSource}`);

    const ext = path.extname(resolvedSource).toLowerCase();
    const isCode = [".js", ".jsx", ".ts", ".tsx", ".php", ".py", ".rb", ".go", ".rs", ".c", ".cpp", ".java", ".vue", ".svelte"].includes(ext);
    if (isCode && !process.argv.includes("--force")) {
      throw new Error(`Le code source (${ext}) se modifie dans le dépôt Git du projet (ajouter --force si demandé explicitement dans les Fichiers Partagés).`);
    }

    // Args optionnels: [nom-destination] [projet]
    let destName = null;
    let targetProject = null;
    if (args[2]) {
      // Si args[2] correspond à un projet connu, alors args[2] est le projet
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

    const dir = await ensureProjectDir(targetProject.id);
    const filename = sanitizeFilename(destName || path.basename(resolvedSource));
    const targetPath = path.join(dir, filename);

    await fs.copyFile(resolvedSource, targetPath);
    await fs.chmod(targetPath, 0o600).catch(() => {});
    let folder = null;
    if (folderOption) {
      const service = new ProjectFilesService({ dataDir });
      folder = await service.createFolder(targetProject.id, folderOption);
      await service.moveFile(targetProject.id, filename, folder);
    }
    const senderId = process.env.NOYAU_SESSION_ID;
    if (senderId) await recordFileDelivery(dataDir, sessions[senderId]?.agentId || senderId, { projectId: targetProject.id, name: filename, size: stat.size, extension: path.extname(filename).toLowerCase(), at: new Date().toISOString() }).catch(() => {});

    print({
      success: true,
      action: "put",
      project: targetProject.name,
      projectId: targetProject.id,
      filename,
      ...(folder ? { folder } : {}),
      size: stat.size,
      sizeFormatted: formatBytes(stat.size),
      savedTo: targetPath,
      url: `/api/projects/${encodeURIComponent(targetProject.id)}/files/${encodeURIComponent(filename)}`,
      previewHint: `Le fichier s'affiche en pièce jointe de ta réponse. Cite « ${filename} » et ne renvoie pas vers la section Fichiers.`,
    });
    process.exit(0);
  }

  if (["get", "pull", "download", "recuperer"].includes(command)) {
    const filename = args[1];
    if (!filename) {
      throw new Error("Usage: node scripts/noyau-file.mjs get <nom-fichier> [chemin-destination] [projet]");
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
      throw new Error(`Fichier « ${filename} » introuvable dans le dossier partagé du projet ${targetProject.name}`);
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
    if (!filename) throw new Error("Usage: node scripts/noyau-file.mjs delete <nom-fichier> [projet]");
    const targetProject = await resolveProject(args[2], { projects, sessions, cwd });
    const dir = await ensureProjectDir(targetProject.id);
    const safeName = sanitizeFilename(filename);
    const target = path.join(dir, safeName);
    await fs.unlink(target).catch(() => {
      throw new Error(`Fichier introuvable : ${safeName}`);
    });
    print({ success: true, action: "delete", project: targetProject.name, filename: safeName });
    process.exit(0);
  }

  throw new Error(`Commande inconnue : « ${command} ». Commandes valides : list, put, get, path, delete, projects.`);
} catch (error) {
  process.stderr.write(`Erreur: ${error.message}\n`);
  process.exit(1);
}
