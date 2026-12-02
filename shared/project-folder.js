// SPDX-License-Identifier: AGPL-3.0-only
// Dossier d'un projet sans chemin choisi : même nom que celui que crée le serveur au premier agent.
export function folderName(value) {
  return String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

export function projectFolder(project, workspaceRoot) {
  if (project?.rootPath) return { path: project.rootPath, automatic: false };
  const root = String(workspaceRoot || "~/projects").replace(/\/+$/, "");
  return { path: `${root}/${folderName(project?.name) || "…"}`, automatic: true };
}
