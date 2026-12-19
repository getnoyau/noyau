// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { totalTodoUnread } from "../../../packages/shared/todo-unread.js";
import { isShared } from "../access-control.js";
import { TASK_MODES, taskStatuses } from "../board-service.js";
import { syncJiraProject } from "../jira-sync.js";
import { logSwallowed, swallow } from "../observability.js";
import { decorateStale, projectPrefix, ticketBranch } from "../task-lifecycle.js";
import { accessError, folderAccessLevel, todoAccessLevel, visibleForeignFolders } from "../todo-access.js";
import { resolveFolderProjectId } from "../todo-document.js";
import { ROOT_FOLDER, TodoService } from "../todo-service.js";

const TODO_UNREAD_TTL_MS = 60_000;
const TICKET_CONTEXT_COMMENTS = 3;

// Cross-profile todo views, shared-project migration, unread badge caching, Jira sync, and runtime routing.
export function createTodoRuntimeService({
  boardService,
  ensureProfileRuntime,
  folderSharing,
  foreignSharedProjects,
  jiraAccounts,
  ownedProjects,
  profileService,
  projectAccessLevel,
  projectPayload,
  projectWritable,
  projects,
  store,
  todoSeenService,
}) {
  // Badge count cache: any todo file write, seen marker, mutating request, or external file edit changes the signature.
  let todoStateGeneration = 0;
  const todoUnreadCache = new Map();

  function bumpStateGeneration() {
    todoStateGeneration += 1;
  }

  async function syncAndCleanForeignSharedProjects(profile, view, runtime) {
    // Only migrate local tasks into shared projects where this profile has write access.
    const foreign = new Map(
      [...foreignSharedProjects(profile.id)]
        .map(([ownerId, owned]) => [ownerId, new Map([...owned].filter(([id]) => projectWritable(profile.id, id)))])
        .filter(([, owned]) => owned.size),
    );
    if (!foreign.size) return { folders: [...view.folders], todos: [...view.todos] };

    const foreignProjectIds = new Set();
    for (const [, owned] of foreign) {
      for (const pid of owned.keys()) foreignProjectIds.add(pid);
    }

    const orphanLocalFolders = view.folders.filter((folder) => {
      const pid = resolveFolderProjectId(folder, view.folders);
      return pid && foreignProjectIds.has(pid);
    });
    const orphanFolderIds = new Set(orphanLocalFolders.map((folder) => folder.id));
    const localTasksToMigrate = view.todos.filter(
      (todo) => orphanFolderIds.has(todo.folderId) || (todo.projectId && foreignProjectIds.has(todo.projectId)),
    );

    if (orphanLocalFolders.length > 0 || localTasksToMigrate.length > 0) {
      for (const [ownerId, owned] of foreign) {
        const ownerRuntime = await ensureProfileRuntime(ownerId);
        const ownerProjects = [...owned].map(([id, project]) => ({ id, name: project.name }));
        const ownerView = await ownerRuntime.todoService.syncProjectFolders(ownerProjects);

        for (const task of localTasksToMigrate) {
          const localFolder = orphanLocalFolders.find((folder) => folder.id === task.folderId);
          const pid = task.projectId || resolveFolderProjectId(localFolder, view.folders);
          if (!pid || !owned.has(pid)) continue;

          const exists = ownerView.todos.some(
            (todo) => todo.id === task.id || todo.text.trim().toLowerCase() === task.text.trim().toLowerCase(),
          );
          if (!exists) {
            let destFolderId = null;
            const ownerRootFolder = ownerView.folders.find((folder) => folder.projectId === pid && !folder.parentId);
            const ownerSubFolders = ownerView.folders.filter((folder) => folder.parentId === ownerRootFolder?.id);

            if (localFolder?.name) {
              const cleanLocalName = localFolder.name.replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim().toLowerCase();
              const matchedSub = ownerSubFolders.find(
                (folder) => folder.name.replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim().toLowerCase() === cleanLocalName,
              );
              if (matchedSub) destFolderId = matchedSub.id;
            }
            if (!destFolderId) {
              const isDesign = /design|graphisme|visuel|maquette|fond|octane|arrière-plan|bulle|perle|badge|logo|couleur|asset/i.test(task.text);
              if (isDesign) {
                let designSub = ownerSubFolders.find((folder) => /design|graphisme|visuel/i.test(folder.name));
                if (!designSub && ownerRootFolder) {
                  const res = await ownerRuntime.todoService.addFolder({
                    name: "🎨 Design",
                    parentId: ownerRootFolder.id,
                    projectId: pid,
                  });
                  designSub = res.folders.find((folder) => folder.parentId === ownerRootFolder.id && /design/i.test(folder.name));
                  if (designSub) ownerSubFolders.push(designSub);
                }
                if (designSub) destFolderId = designSub.id;
              }
            }
            if (!destFolderId) {
              const devSub = ownerSubFolders.find((folder) => /développement|dev/i.test(folder.name));
              destFolderId = devSub ? devSub.id : ownerRootFolder?.id;
            }

            const { todo: added } = await ownerRuntime.todoService.add({
              text: task.text,
              startDate: task.startDate || null,
              dueDate: task.dueDate || null,
              dueTime: task.dueTime || null,
              priority: task.priority || "medium",
              status: task.status || "todo",
              folderId: destFolderId,
              projectId: pid,
              kind: task.kind || "user",
              author: task.author || profile.name,
            });
            if (task.comments?.length > 0) {
              await ownerRuntime.todoService.update(added.id, { comments: task.comments });
            }
          }
          await runtime.todoService.remove(task.id).catch(swallow("todo.transfer.remove"));
        }

        for (const folder of orphanLocalFolders) {
          await runtime.todoService.removeFolder(folder.id, { force: true }).catch(swallow("todo.transfer.remove-folder"));
        }
      }
    }

    const cleanFolders = view.folders.filter((folder) => {
      const pid = resolveFolderProjectId(folder, view.folders);
      return !pid || !foreignProjectIds.has(pid);
    });
    const cleanFolderIds = new Set(cleanFolders.map((folder) => folder.id));
    const cleanTodos = view.todos.filter(
      (todo) => cleanFolderIds.has(todo.folderId) && (!todo.projectId || !foreignProjectIds.has(todo.projectId)),
    );
    return { folders: cleanFolders, todos: cleanTodos };
  }

  async function todoUnreadSignature(profile) {
    const parts = [todoStateGeneration, TodoService.writes, todoSeenService.version];
    const ids = [
      profile.id,
      ...profileService.list().filter((other) => other.id !== profile.id && !other.disabled).map((other) => other.id),
    ];
    for (const id of ids) {
      const runtime = await ensureProfileRuntime(id);
      const stat = await fs.stat(await runtime.todoService.resolvedFile()).catch(() => null);
      parts.push(`${id}:${stat ? `${stat.mtimeMs}:${stat.size}` : "-"}`);
    }
    return parts.join("|");
  }

  async function todoUnreadCount(profile) {
    const signature = await todoUnreadSignature(profile);
    const cached = todoUnreadCache.get(profile.id);
    if (cached && cached.signature === signature && Date.now() - cached.at < TODO_UNREAD_TTL_MS) {
      return cached.unread;
    }
    return (await todosView(profile, signature)).unread || 0;
  }

  // Task style of a project: its own setting, else its owner's default; tickets carry PREFIX-n keys.
  function projectTaskSettings(projectId) {
    const project = projects.get(projectId);
    const mode = project?.taskMode || boardService.cache?.[project?.profileId]?.defaultTaskMode || "kanban";
    const codeRepo = Boolean(project?.gitRemote || (project?.rootPath && existsSync(path.join(project.rootPath, ".git"))));
    return {
      mode: TASK_MODES.includes(mode) ? mode : "kanban",
      prefix: project?.ticketPrefix || projectPrefix(project?.name),
      backend: project?.taskBackend?.kind === "jira" ? "jira" : "noyau",
      codeRepo,
    };
  }

  // Projects in Tickets mode: tasks without a key get the next one, oldest first.
  async function assignTicketKeys(profileId, todoService) {
    await boardService.settings(profileId);
    const prefixes = Object.fromEntries(
      ownedProjects(profileId)
        .map(([id]) => [id, projectTaskSettings(id)])
        .filter(([, task]) => task.mode === "tickets" && task.backend !== "jira")
        .map(([id, task]) => [id, task.prefix]),
    );
    if (Object.keys(prefixes).length) {
      await todoService.assignTicketKeys(prefixes);
    }
  }

  // Jira-backed project: one sync pass with the owner's Jira site.
  async function syncJiraTasks(projectId) {
    const link = projects.get(projectId)?.taskBackend;
    if (link?.kind !== "jira" || !link.profileId) return null;
    const { api } = jiraAccounts.client(link.profileId);
    const { todoService } = await ensureProfileRuntime(link.profileId);
    const statuses = taskStatuses(await boardService.settings(link.profileId));
    return syncJiraProject({ projectId, link, api, service: todoService, statuses });
  }

  async function syncAllJira() {
    for (const [id, project] of Object.entries(projects.all())) {
      if (project?.taskBackend?.kind !== "jira") continue;
      try {
        await syncJiraTasks(id);
      } catch (error) {
        console.warn(`Jira ${id}: ${error.message}`);
      }
    }
  }

  // Linking makes the project a ticket project (Jira keys name the branches); unlinking keeps its tasks and keys.
  async function saveTaskBackend(id, backend, profileId) {
    const current = projects.get(id);
    const next = { ...current, updatedAt: new Date().toISOString() };
    if (backend) Object.assign(next, { taskBackend: backend, taskMode: "tickets" });
    else delete next.taskBackend;
    await projects.set(id, next);
    return projectPayload(id, next, profileId);
  }

  function todoAccessContext(ownerId, viewerId, folders) {
    return {
      ownerId,
      viewerId,
      folders,
      projectLevel: (projectId) => projectAccessLevel(viewerId, projectId),
      ownerWrites: (projectId) => projectWritable(ownerId, projectId),
      folderSharing: (owner, folderId) => folderSharing.get(`todo:${owner}/${folderId}`),
    };
  }

  function assertProjectWritable(profileId, projectId) {
    const error = projectId ? accessError(projectAccessLevel(profileId, projectId), "write", "Project not found.") : null;
    if (error) throw error;
  }

  async function todoRuntime(profile, { todoId = null, folderId = null, projectId = null }, need = "write") {
    if (projectId && !folderId && !todoId) {
      const level = projectAccessLevel(profile.id, projectId);
      const error = accessError(level, need, "Project not found.");
      if (error) throw error;
      return await ensureProfileRuntime(level === "owner" ? profile.id : projects.get(projectId).profileId);
    }
    const ownRt = await ensureProfileRuntime(profile.id);
    if (folderId && folderId !== ROOT_FOLDER) {
      if (await ownRt.todoService.folder(folderId)) return ownRt;
      for (const other of profileService.list()) {
        if (other.id === profile.id) continue;
        const ownerRt = await ensureProfileRuntime(other.id);
        if (!(await ownerRt.todoService.folder(folderId))) continue;
        const { folders } = await ownerRt.todoService.list();
        const error = accessError(folderAccessLevel(folderId, todoAccessContext(other.id, profile.id, folders)), need, "Folder not found.");
        if (error) throw error;
        return ownerRt;
      }
      throw Object.assign(new Error("Folder not found."), { statusCode: 404 });
    }
    if (todoId) {
      if (await ownRt.todoService.find(todoId)) return ownRt;
      for (const other of profileService.list()) {
        if (other.id === profile.id) continue;
        const ownerRt = await ensureProfileRuntime(other.id);
        if (!(await ownerRt.todoService.find(todoId))) continue;
        const { folders, todos } = await ownerRt.todoService.list();
        const error = accessError(
          todoAccessLevel(todos.find((item) => item.id === todoId), todoAccessContext(other.id, profile.id, folders)),
          need,
          "Task not found.",
        );
        if (error) throw error;
        return ownerRt;
      }
      throw Object.assign(new Error("Task not found."), { statusCode: 404 });
    }
    return ownRt;
  }

  async function ticketToStart(request, todoId) {
    const runtime = await todoRuntime(request.profile, { todoId: String(todoId) });
    const todo = (await runtime.todoService.list()).todos.find((item) => item.id === todoId);
    if (!todo) throw Object.assign(new Error("Task not found."), { statusCode: 404 });
    if (!todo.projectId) throw new Error("Link the task to a project before starting an agent for it.");
    if (request.body.projectId && request.body.projectId !== todo.projectId) {
      throw new Error("The task belongs to another project.");
    }
    const label = todo.key || `tache-${todo.id.split("-").pop().slice(-4)}`;
    const branch = todo.branch || ticketBranch(label, todo.text);
    const comments = (todo.comments || [])
      .filter((comment) => comment.kind === "user")
      .slice(-TICKET_CONTEXT_COMMENTS)
      .map((comment) => `- ${comment.text}`);
    const prompt = [
      `${todo.key ? `${todo.key} · ` : ""}${todo.text}`,
      comments.length ? `Details:\n${comments.join("\n")}` : null,
    ].filter(Boolean).join("\n\n");
    return { runtime, todo, branch, prompt };
  }

  async function todosView(profile, signature = null) {
    signature ??= await todoUnreadSignature(profile);
    const runtime = await ensureProfileRuntime(profile.id);
    const mine = ownedProjects(profile.id).map(([id, project]) => ({ id, name: project.name }));
    await assignTicketKeys(profile.id, runtime.todoService);
    const view = await runtime.todoService.syncProjectFolders(mine);
    const clean = await syncAndCleanForeignSharedProjects(profile, view, runtime);
    const cleanTodos = clean.todos.map((todo) => {
      const proj = todo.projectId ? projects.get(todo.projectId) : null;
      const visibleToOthers = todo.shared === true || (isShared(proj?.sharing) && todo.shared !== false);
      return { ...todo, shared: visibleToOthers, ownerProfileId: profile.id, ownerName: profile.name };
    });
    const merged = {
      todos: cleanTodos,
      folders: clean.folders.map((folder) => {
        const sharing = folderSharing.get(`todo:${profile.id}/${folder.id}`);
        return sharing ? { ...folder, sharing } : folder;
      }),
    };

    // Other profiles' lists: only folders and tasks reachable by this profile (shared project, shared folder, or assignment).
    const existingTodoIds = new Set(merged.todos.map((todo) => todo.id));
    const foreign = foreignSharedProjects(profile.id);
    for (const other of profileService.list()) {
      if (other.id === profile.id || other.disabled) continue;
      const ownerRuntime = await ensureProfileRuntime(other.id);
      const owned = foreign.get(other.id);
      const remote = owned
        ? await ownerRuntime.todoService.syncProjectFolders([...owned].map(([id, project]) => ({ id, name: project.name })))
        : await ownerRuntime.todoService.list();
      const ctx = todoAccessContext(other.id, profile.id, remote.folders);
      for (const folder of visibleForeignFolders(ctx)) {
        merged.folders.push({
          ...folder,
          projectId: resolveFolderProjectId(folder, remote.folders),
          ownerProfileId: other.id,
          ownerName: other.name,
        });
      }
      for (const todo of remote.todos) {
        if (existingTodoIds.has(todo.id)) continue;
        const access = todoAccessLevel(todo, ctx);
        if (!access) continue;
        existingTodoIds.add(todo.id);
        merged.todos.push({ ...todo, shared: true, access, ownerProfileId: other.id, ownerName: other.name });
      }
    }

    const boardSettings = await boardService.settings(profile.id);
    merged.columns = boardSettings.columns;
    merged.correction = boardSettings.correction;
    merged.taskSettings = {
      defaultTaskMode: boardSettings.defaultTaskMode,
      staleDays: boardSettings.staleDays,
      autoClose: boardSettings.autoClose,
    };
    const projectIds = [
      ...new Set(
        merged.todos
          .map((todo) => todo.projectId)
          .concat(ownedProjects(profile.id).map(([id]) => id))
          .filter((id) => id && projects.get(id)),
      ),
    ];
    merged.projectTasks = Object.fromEntries(projectIds.map((id) => [id, projectTaskSettings(id)]));
    merged.todos = decorateStale(merged.todos, { staleDays: boardSettings.staleDays }).map((todo) => {
      const agent = todo.sessionId ? store.get(todo.sessionId) : null;
      return agent ? { ...todo, sessionName: agent.name || null, sessionArchived: Boolean(agent.archived) } : todo;
    });
    const reviewCol = boardSettings.columns?.find((col) => col.id === "review" || col.kind === "review");
    if (reviewCol && reviewCol.enabled === false) {
      for (const todo of merged.todos) {
        if (todo.status === "review") {
          todo.status = "done";
          todo.completed = true;
        }
      }
    }
    const seen = await todoSeenService.bootstrap(profile.id, merged.todos);
    merged.todos = todoSeenService.decorate(merged.todos, seen);
    merged.unread = totalTodoUnread(merged.todos);
    todoUnreadCache.set(profile.id, { signature, unread: merged.unread, at: Date.now() });
    return merged;
  }

  // The project is already gone: an unreachable task list is logged and never fails the deletion.
  async function removeProjectFolder(profileId, projectId) {
    try {
      const { todoService } = await ensureProfileRuntime(profileId);
      await todoService.removeProjectFolders((id) => id === projectId);
    } catch (error) {
      logSwallowed("todo.project-folder", error);
    }
  }

  // Folders left by projects deleted before their folder followed them. Returns how many were removed.
  async function removeOrphanFolders() {
    let removed = 0;
    for (const profile of profileService.list()) {
      if (profile.disabled) continue;
      try {
        const { todoService } = await ensureProfileRuntime(profile.id);
        removed += (await todoService.removeProjectFolders((id) => !projects.get(id), { emptyOnly: true })).removed;
      } catch (error) {
        logSwallowed("todo.orphan-folders", error);
      }
    }
    return removed;
  }

  return {
    assignTicketKeys,
    assertProjectWritable,
    bumpStateGeneration,
    projectTaskSettings,
    removeOrphanFolders,
    removeProjectFolder,
    resolveFolderProjectId,
    saveTaskBackend,
    syncAllJira,
    syncJiraTasks,
    ticketToStart,
    todoAccessContext,
    todoRuntime,
    todoUnreadCount,
    todosView,
  };
}
