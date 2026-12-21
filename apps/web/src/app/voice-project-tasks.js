// SPDX-License-Identifier: AGPL-3.0-only
import { profileCacheKey } from "./profile.js";

// "Tasks of project X": the Tasks view opens on the folder of that project, the same one a click on it selects.
export async function showProjectTasks(api, projectId) {
  try {
    const { folders = [] } = await api("/api/todos");
    const folder = folders.find((item) => item.projectId === projectId && !item.parentId);
    if (!folder) return;
    localStorage.setItem(profileCacheKey("todo-folder"), folder.id);
    localStorage.setItem(profileCacheKey(`todo-subfolder-${folder.id}`), "all");
    // Already on screen: the view follows without a reload.
    window.dispatchEvent(new CustomEvent("noyau:todo-folder", { detail: folder.id }));
  } catch { /* the Tasks view still opens, unfiltered */ }
}
