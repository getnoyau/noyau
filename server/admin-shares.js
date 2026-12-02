// SPDX-License-Identifier: AGPL-3.0-only
// Vue d'ensemble des partages pour l'admin, et retrait d'une personne d'un partage. Pur : testé hors serveur.
import { isShared, normalizeSharing } from "./access-control.js";

const excludedOf = (sharing) => (sharing?.excluded?.length ? { excluded: sharing.excluded } : {});
const people = (sharing) => (sharing?.mode === "everyone" ? [{ id: "*", access: sharing.access || "write" }] : sharing?.mode === "users" ? sharing.users : []);

// projects: [[id, project]], folders: [[key, sharing]]; ownerOf(project), projectName(id), todoFolderName(ownerId, folderId).
export function listShares({ projects, folders, ownerOf, projectName = () => null, todoFolderName = () => null }) {
  const out = [];
  for (const [id, project] of projects) {
    const users = people(project.sharing);
    if (users.length) out.push({ kind: "project", key: id, ownerId: ownerOf(project), projectId: id, label: project.name || id, mode: project.sharing.mode, users, ...excludedOf(project.sharing) });
  }
  for (const [key, sharing] of folders) {
    const users = people(sharing);
    if (!users.length) continue;
    let match = /^todo:([^/]+)\/(.+)$/.exec(key);
    if (match) {
      out.push({ kind: "todo-folder", key, ownerId: match[1], projectId: null, label: todoFolderName(match[1], match[2]) || match[2], mode: sharing.mode, users, ...excludedOf(sharing) });
      continue;
    }
    match = /^files:([^/]+)\/(.+)$/.exec(key);
    if (match) {
      const project = projects.find(([id]) => id === match[1])?.[1];
      if (project) out.push({ kind: "files-folder", key, ownerId: ownerOf(project), projectId: match[1], label: `${projectName(match[1]) || match[1]} / ${match[2]}`, mode: sharing.mode, users, ...excludedOf(sharing) });
    }
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label, "fr"));
}

// Notes et carnets partagés directement (l'accès hérité d'un projet n'est pas un partage) ; une note à la corbeille n'apparaît pas.
export function listNoteShares({ notes = [], notebooks = [] }) {
  const out = [];
  for (const notebook of notebooks) {
    const users = people(notebook.sharing);
    if (users.length) out.push({ kind: "notebook", key: notebook.id, ownerId: notebook.ownerId, projectId: notebook.projectId || null, label: notebook.name || notebook.id, mode: notebook.sharing.mode, users, ...excludedOf(notebook.sharing) });
  }
  for (const note of notes) {
    const users = note.trashedAt ? [] : people(note.sharing);
    if (users.length) out.push({ kind: "note", key: note.id, ownerId: note.ownerId, projectId: null, label: note.title || note.id, mode: note.sharing.mode, users, ...excludedOf(note.sharing) });
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label, "fr"));
}

// "*" retire le partage à tout le monde. Renvoie null si la personne n'y figurait pas.
export function withoutUser(sharing, userId) {
  const current = normalizeSharing(sharing);
  if (userId === "*") return current.mode === "private" ? null : { mode: "private", users: [] };
  if (current.mode !== "users" || !current.users.some((user) => user.id === userId)) return null;
  return normalizeSharing({ mode: "users", users: current.users.filter((user) => user.id !== userId) });
}

export { isShared };
