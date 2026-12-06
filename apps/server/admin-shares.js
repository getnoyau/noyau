// SPDX-License-Identifier: AGPL-3.0-only
// Overview of shares for the admin, and removal of a person from a share. Pure: tested outside the server.
import { normalizeSharing } from "./access-control.js";

const excludedOf = (sharing) => (sharing?.excluded?.length ? { excluded: sharing.excluded } : {});
const pausedOf = (sharing) => (sharing?.paused ? { paused: true } : {});
const people = (sharing) => (sharing?.mode === "everyone" ? [{ id: "*", access: sharing.access || "write" }] : sharing?.mode === "users" ? sharing.users : []);

// projects: [[id, project]], folders: [[key, sharing]]; ownerOf(project), projectName(id), todoFolderName(ownerId, folderId).
export function listShares({ projects, folders, ownerOf, projectName = () => null, todoFolderName = () => null }) {
  const out = [];
  for (const [id, project] of projects) {
    const users = people(project.sharing);
    if (users.length) out.push({ kind: "project", key: id, ownerId: ownerOf(project), projectId: id, label: project.name || id, mode: project.sharing.mode, users, ...excludedOf(project.sharing), ...pausedOf(project.sharing) });
  }
  for (const [key, sharing] of folders) {
    const users = people(sharing);
    if (!users.length) continue;
    let match = /^todo:([^/]+)\/(.+)$/.exec(key);
    if (match) {
      out.push({ kind: "todo-folder", key, ownerId: match[1], projectId: null, label: todoFolderName(match[1], match[2]) || match[2], mode: sharing.mode, users, ...excludedOf(sharing), ...pausedOf(sharing) });
      continue;
    }
    match = /^files:([^/]+)\/(.+)$/.exec(key);
    if (match) {
      const project = projects.find(([id]) => id === match[1])?.[1];
      if (project) out.push({ kind: "files-folder", key, ownerId: ownerOf(project), projectId: match[1], label: `${projectName(match[1]) || match[1]} / ${match[2]}`, mode: sharing.mode, users, ...excludedOf(sharing), ...pausedOf(sharing) });
    }
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label, "fr"));
}

// Agents / threads shared directly (independent of project sharing).
export function listAgentShares({ sessions = [], ownerOf = (session) => session.profileId, projectName = () => null }) {
  const out = [];
  for (const [id, session] of sessions) {
    if (!session || session.archived) continue;
    const users = people(session.sharing);
    if (!users.length) continue;
    const projectLabel = session.projectId ? projectName(session.projectId) : null;
    out.push({
      kind: "agent",
      key: id,
      ownerId: ownerOf(session),
      projectId: session.projectId || null,
      label: projectLabel ? `${session.name || id} (${projectLabel})` : (session.name || id),
      mode: session.sharing.mode,
      users,
      ...excludedOf(session.sharing),
      ...pausedOf(session.sharing),
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, "fr"));
}

// Notes and notebooks shared directly (access inherited from a project is not a share); a trashed note does not appear.
export function listNoteShares({ notes = [], notebooks = [] }) {
  const out = [];
  for (const notebook of notebooks) {
    const users = people(notebook.sharing);
    if (users.length) out.push({ kind: "notebook", key: notebook.id, ownerId: notebook.ownerId, projectId: notebook.projectId || null, label: notebook.name || notebook.id, mode: notebook.sharing.mode, users, ...excludedOf(notebook.sharing), ...pausedOf(notebook.sharing) });
  }
  for (const note of notes) {
    const users = note.trashedAt ? [] : people(note.sharing);
    if (users.length) out.push({ kind: "note", key: note.id, ownerId: note.ownerId, projectId: null, label: note.title || note.id, mode: note.sharing.mode, users, ...excludedOf(note.sharing), ...pausedOf(note.sharing) });
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label, "fr"));
}

// "*" removes the share for everyone. Returns null if the person was not listed.
export function withoutUser(sharing, userId) {
  const current = normalizeSharing(sharing);
  if (userId === "*") return current.mode === "private" ? null : { mode: "private", users: [] };
  if (current.mode !== "users" || !current.users.some((user) => user.id === userId)) return null;
  return normalizeSharing({ mode: "users", users: current.users.filter((user) => user.id !== userId), paused: current.paused });
}

// Toggle pause on an existing share without losing its recipient list.
export function withPaused(sharing, paused) {
  const current = normalizeSharing(sharing);
  if (current.mode === "private") return null;
  return normalizeSharing({ ...current, paused: Boolean(paused) });
}

// Add or update a recipient on a resource's sharing list.
export function withUser(sharing, userId, access = "read", { ownerId = null, knownProfile = null } = {}) {
  const current = normalizeSharing(sharing, { ownerId, knownProfile });
  const level = access === "write" ? "write" : "read";
  const nextUsers = (current.mode === "users" ? current.users : []).filter((user) => user.id !== userId);
  nextUsers.push({ id: userId, access: level });
  return normalizeSharing({ mode: "users", users: nextUsers, paused: false }, { ownerId, knownProfile });
}
