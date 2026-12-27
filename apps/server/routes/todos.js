// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";
import { normalizeSharing } from "../access-control.js";
import { taskStatuses } from "../board-service.js";
import { logSwallowed, swallow } from "../observability.js";
import { findDuplicate } from "../task-lifecycle.js";
import { todoAccessLevel } from "../todo-access.js";
import { ROOT_FOLDER } from "../todo-service.js";
import { suggestEmojiForFolder } from "../todo-triage.js";
import { MAX_TRIAGE_PROMPT_CHARS } from "../todos/prompt-triage.js";

const CLOSE_REQUEST_COMMENT_CHARS = 300;
const AUTHOR_NAME_CHARS = 50;

export function todoRoutes({ adminShareList, announceShares, assertProjectWritable, boardService, ensureProfileRuntime, folderSharing, isAdminRequest, localLlm, profileService, projectVisible, projects, promptTriage, store, taskGit, taskLifecycle, taskReviews, textCorrector, todoAccessContext, todoRuntime, todoSeenService, todoUnreadCount, todosView }) {
  const router = createRouter();
  router.get("/api/todos", async (request, response, next) => {
    try {
      const view = await todosView(request.profile);
      response.json({ ...view, storage: storageLabel(request.profile) });
    } catch (error) {
      // A state the screen explains and offers to repair, asked again on every visit: not an error to log each time.
      if (error.publicCode === "todo-unreachable") return response.status(409).json({ error: "Your task list is not reachable.", code: error.publicCode, place: profileService.get(request.profile.id)?.todoFile || null, canChange: isAdminRequest(request) && !request.agentSessionId && !request.apiTokenId });
      next(new Error(`Vault Obsidian indisponible: ${error.message}`));
    }
  });

  router.get("/api/todos/unread", async (request, response, next) => {
    try {
      response.json({ unread: await todoUnreadCount(request.profile) });
    } catch (error) {
      if (error.publicCode === "todo-unreachable") return response.json({ unread: 0, unreachable: true });
      next(new Error(`Vault Obsidian indisponible: ${error.message}`));
    }
  });

  router.get("/api/todos/raw", async (request, response, next) => {
    try {
      const runtime = await ensureProfileRuntime(request.profile.id);
      const raw = await runtime.todoService.readRaw();
      response.json({ raw, storage: storageLabel(request.profile) });
    } catch (error) {
      if (error.publicCode) return next(error);
      next(new Error(`Vault Obsidian indisponible: ${error.message}`));
    }
  });

  router.put("/api/todos/raw", async (request, response, next) => {
    try {
      if (typeof request.body?.raw !== "string") throw new Error("Markdown content required.");
      const raw = request.body.raw;
      const runtime = await ensureProfileRuntime(request.profile.id);
      await runtime.todoService.saveRaw(raw);
      const view = await todosView(request.profile);
      response.json({ raw, ...view, storage: storageLabel(request.profile) });
    } catch (error) {
      next(error);
    }
  });

  // Who a task or comment is credited to. A person is always its own profile; an agent token is its session's name;
  // only the machine key (local agent CLIs) may name an agent itself.
  function todoAuthor(request) {
    const agent = request.body?.authorKind === "agent" || request.body?.kind === "agent";
    const person = { author: request.profile?.name || null, authorId: request.profile?.id || null, kind: "user" };
    if (!agent) return person;
    if (request.agentSessionId) return { author: String(store.get(request.agentSessionId)?.name || "Agent").slice(0, AUTHOR_NAME_CHARS), kind: "agent" };
    if (request.apiTokenId) return { author: `MCP · ${request.apiTokenName || "API"}`.slice(0, AUTHOR_NAME_CHARS), kind: "agent" };
    if (request.masterAuthenticated) return { author: String(request.body?.author || "Agent").slice(0, AUTHOR_NAME_CHARS), kind: "agent" };
    return person;
  }

  router.post("/api/todos", async (request, response, next) => {
    try {
      const projectId = request.body?.projectId || null;
      assertProjectWritable(request.profile.id, projectId);
      const folderId = request.body?.folderId || null;
      const rawText = String(request.body?.text || "");
      const { correction } = await boardService.settings(request.profile.id);
      const { author, kind } = todoAuthor(request);
      const byAgent = kind === "agent";
      const runtime = await todoRuntime(request.profile, { folderId, projectId });
      let status = request.body?.status || "todo";
      if (status === "review") {
        const { columns } = await boardService.settings(request.profile.id);
        const reviewCol = columns?.find((c) => c.id === "review" || c.kind === "review");
        if (reviewCol && reviewCol.enabled === false) {
          status = "done";
        }
      }
      const sessionId = request.agentSessionId || null;
      // An agent re-filing an open task of the project: the request lands on that task, no duplicate.
      if ((byAgent || sessionId) && rawText.trim() && request.body?.force !== true) {
        const { todos } = await runtime.todoService.list();
        const same = findDuplicate(rawText, todos, { projectId });
        if (same) {
          if (same.text.trim() !== rawText.trim()) await runtime.todoService.addComment(same.id, { text: `Demande proche : ${rawText.trim().slice(0, CLOSE_REQUEST_COMMENT_CHARS)}`, author, kind });
          const linked = request.body?.start === true && sessionId ? (await taskLifecycle.take(runtime.todoService, runtime.profileId, same, sessionId)).todo : same;
          return response.status(200).json({ todo: linked, linked: true, similarity: same.similarity, ...(await todosView(request.profile)) });
        }
      }
      const start = Boolean(sessionId && (request.body?.start === true || status === "doing"));
      if (start) status = taskStatuses(await boardService.settings(runtime.profileId)).doing || status;
      const projectObj = projectId ? projects.get(projectId) : null;
      const defaultShared = Boolean(projectObj?.shared);
      const assignee = request.body?.assignee || null;
      const isBoth = assignee === "all" || assignee === "both";
      const shared = request.body?.shared !== undefined ? Boolean(request.body.shared) : (isBoth || defaultShared);
      const { todo } = await runtime.todoService.add({
        text: rawText,
        startDate: request.body?.startDate || null,
        dueDate: request.body?.dueDate || null,
        dueTime: request.body?.dueTime || null,
        priority: request.body?.priority !== undefined ? request.body.priority : "medium",
        status,
        projectId,
        folderId,
        kind: byAgent ? "agent" : "user",
        author,
        shared,
        assignee,
        links: { ...(start ? { sessionId } : {}), ...(["bug", "feature", "chore"].includes(request.body?.type) ? { type: request.body.type } : {}) },
      });
      if (!byAgent) {
        await todoSeenService.mark(request.profile.id, todo.id);
      }
      const createdView = await todosView(request.profile);
      // Tickets mode keys the task while building the view: answer with the keyed copy.
      response.status(201).json({ todo: createdView.todos?.find((item) => item.id === todo.id) || todo, ...createdView });

      // Spelling fix by the local model in the background: the task is added right away.
      if (correction && !byAgent && rawText.trim()) {
        (async () => {
          try {
            const corrected = await textCorrector.correct(rawText, { context: "todo" });
            if (corrected && corrected.trim() && corrected.trim() !== rawText.trim()) {
              await runtime.todoService.update(todo.id, { text: corrected.trim() });
            }
          } catch (error) {
            logSwallowed("todo.correct", error);
          }
        })();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/todos/triage", async (request, response, next) => {
    try {
      const rawText = String(request.body?.text || "").trim();
      const projectId = request.body?.projectId || null;
      if (!rawText) throw new Error("Text required.");
      const text = rawText.slice(0, MAX_TRIAGE_PROMPT_CHARS);
      if (projectId && !projectVisible(request.profile.id, projectId)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      if (projectId && projects.get(projectId)?.todoTracking === false) return response.json({ accepted: false });
      if (promptTriage.alreadyTriaged(projectId || request.body?.sessionId || "", text)) return response.json({ accepted: false });
      response.status(202).json({ accepted: true });

      const claimed = typeof request.body?.sessionId === "string" ? store.get(request.body.sessionId) : null;
      const sessionId = request.agentSessionId || (claimed && claimed.profileId === request.profile.id ? request.body.sessionId : null);
      promptTriage.queue(request.profile, text, projectId, sessionId);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/todos/seen", async (request, response, next) => {
    try {
      const view = await todosView(request.profile);
      const ids = Array.isArray(request.body?.ids) && request.body.ids.length ? new Set(request.body.ids) : null;
      await todoSeenService.markTodos(request.profile.id, ids ? view.todos.filter((todo) => ids.has(todo.id)) : view.todos);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/todos/settings", async (request, response, next) => {
    try {
      if (request.body?.correction !== undefined) await boardService.setCorrection(request.profile.id, request.body.correction);
      const options = Object.fromEntries(["defaultTaskMode", "staleDays", "autoClose"].filter((key) => request.body?.[key] !== undefined).map((key) => [key, request.body[key]]));
      if (Object.keys(options).length) await boardService.setOptions(request.profile.id, options).catch((error) => { throw Object.assign(error, { statusCode: 400 }); });
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/todos/:id", async (request, response, next) => {
    try {
      const changes = {};
      if (request.body?.text !== undefined) changes.text = request.body.text;
      if (request.body?.status !== undefined) {
        let nextStatus = request.body.status;
        if (nextStatus === "review") {
          const { columns } = await boardService.settings(request.profile.id);
          const reviewCol = columns?.find((c) => c.id === "review" || c.kind === "review");
          if (reviewCol && reviewCol.enabled === false) {
            nextStatus = "done";
          }
        }
        changes.status = nextStatus;
      }
      if (request.body?.priority !== undefined) changes.priority = request.body.priority;
      if (request.body?.completed !== undefined) changes.completed = request.body.completed === true;
      if (request.body?.dueDate !== undefined) changes.dueDate = request.body.dueDate || null;
      if (request.body?.dueTime !== undefined) changes.dueTime = request.body.dueTime || null;
      if (request.body?.startDate !== undefined) changes.startDate = request.body.startDate || null;
      if (request.body?.shared !== undefined) changes.shared = Boolean(request.body.shared);
      if (request.body?.assignee !== undefined) {
        changes.assignee = request.body.assignee;
        if (changes.assignee === "all" || changes.assignee === "both") {
          changes.shared = true;
        }
      }
      if (request.body?.takenBy === null) changes.takenBy = null;
      // Lifecycle links: an agent reports its branch, PR or commit; anyone may clear a link or dismiss a proposal.
      for (const field of ["branch", "pr", "commit", "type", "key"]) if (request.body?.[field] !== undefined) changes[field] = request.body[field];
      if (request.body?.sessionId === null) changes.sessionId = null;
      if (request.body?.proposal === null) changes.proposal = null;
      if (changes.key !== undefined && (request.agentSessionId || todoAuthor(request).kind === "agent")) delete changes.key;
      if (request.body?.projectId !== undefined) {
        changes.projectId = request.body.projectId || null;
        assertProjectWritable(request.profile.id, changes.projectId);
      }
      if (request.body?.folderId !== undefined) changes.folderId = request.body.folderId || ROOT_FOLDER;
      const source = await todoRuntime(request.profile, { todoId: request.params.id });
      if (Array.isArray(request.body?.comments)) {
        const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
        changes.comments = keepCommentAuthors(current?.comments || [], request.body.comments, todoAuthor(request));
      }
      // An agent taking a ticket: refused if another agent holds it, checked here so it never has two holders.
      if (typeof request.body?.claim === "string" && request.body.claim.trim()) {
        const claimant = request.body.claim.trim().slice(0, AUTHOR_NAME_CHARS);
        const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
        if (!current) return response.status(404).json({ error: "Task not found." });
        if (current.takenBy && current.takenBy !== claimant) return response.status(409).json({ error: `Already claimed by “${current.takenBy}”.` });
        changes.takenBy = claimant;
        // Taking a task ties it to the caller's session and puts it in progress.
        if (request.agentSessionId) {
          changes.sessionId = request.agentSessionId;
          const { doing } = taskStatuses(await boardService.settings(source.profileId));
          if (doing && changes.status === undefined && ["todo", "review"].includes(current.status)) changes.status = doing;
        }
      }
      if (source.profileId !== request.profile.id && (changes.shared !== undefined || changes.assignee !== undefined)) {
        await assertSharingChange(source, request.params.id, changes);
      }
      const target = changes.folderId === undefined ? source : await todoRuntime(request.profile, { folderId: changes.folderId });
      if (target === source) {
        const { todo } = await source.todoService.update(request.params.id, changes);
        return response.json({ todo, ...(await todosView(request.profile)) });
      }
      // Owner change: the task is recreated in the target folder, then removed from the old one.
      const current = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
      if (!current) throw Object.assign(new Error("Task not found."), { statusCode: 404 });
      const { todo } = await target.todoService.add({
        text: changes.text ?? current.text,
        startDate: changes.startDate === undefined ? current.startDate : changes.startDate,
        dueDate: changes.dueDate === undefined ? current.dueDate : changes.dueDate,
        dueTime: changes.dueTime === undefined ? current.dueTime : changes.dueTime,
        priority: changes.priority === undefined ? current.priority : changes.priority,
        folderId: changes.folderId,
        status: changes.status ?? current.status,
        shared: changes.shared !== undefined ? Boolean(changes.shared) : (current.shared || false),
        assignee: changes.assignee !== undefined ? changes.assignee : (current.assignee || null),
        links: { ...current, ...changes },
      });
      if (current.comments?.length) {
        await target.todoService.update(todo.id, { comments: current.comments });
      }
      await source.todoService.remove(request.params.id);
      response.json({ todo, ...(await todosView(request.profile)) });
    } catch (error) {
      next(error);
    }
  });

  // Someone else's task: a writer may hand it to a profile that already reaches it, never open it to everyone.
  async function assertSharingChange(source, todoId, changes) {
    const { todos, folders } = await source.todoService.list();
    const current = todos.find((item) => item.id === todoId);
    if (!current) throw Object.assign(new Error("Task not found."), { statusCode: 404 });
    const wide = (todo) => todo.shared === true || todo.assignee === "all" || todo.assignee === "both";
    const next = { ...current, ...changes };
    if (wide(next) && !wide(current)) throw Object.assign(new Error("Only the task owner can share it with everyone."), { statusCode: 403 });
    const assignee = changes.assignee;
    if (!assignee || assignee === current.assignee || assignee === "all" || assignee === "both" || assignee === source.profileId) return;
    const reach = todoAccessLevel({ ...current, assignee: null, shared: false }, todoAccessContext(source.profileId, assignee, folders));
    if (!reach) throw Object.assign(new Error("This person cannot access the task. Only its owner can assign it to them."), { statusCode: 403 });
  }

  // Git tracking of one task (branch, PR, CI, review, merged commit): read on demand, cached by the service.
  router.get("/api/todos/:id/git", async (request, response, next) => {
    try {
      const source = await todoRuntime(request.profile, { todoId: request.params.id });
      const todo = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
      if (!todo) return response.status(404).json({ error: "Task not found." });
      const hidden = todo.projectId && !projectVisible(request.profile.id, todo.projectId);
      if (!taskGit || hidden || (!todo.branch && !todo.pr?.number && !todo.commit)) return response.json({ git: null });
      response.set("Cache-Control", "no-store").json({ git: await taskGit.summary(todo, { fresh: request.query?.fresh === "1" }) });
    } catch (error) {
      next(error);
    }
  });
  // Second-model review of one task: verdict, rounds and line-anchored findings.
  async function reviewedTask(request) {
    const source = await todoRuntime(request.profile, { todoId: request.params.id });
    const todo = (await source.todoService.list()).todos.find((item) => item.id === request.params.id);
    if (!todo || (todo.projectId && !projectVisible(request.profile.id, todo.projectId))) throw Object.assign(new Error("Task not found."), { statusCode: 404 });
    return { source, todo };
  }
  router.get("/api/todos/:id/review", async (request, response, next) => {
    try {
      const { todo } = await reviewedTask(request);
      const record = taskReviews?.get(todo.id) || null;
      response.set("Cache-Control", "no-store").json({ review: record ? { ...record, ...todo.aiReview, findings: record.findings || [] } : null, settings: taskReviews ? taskReviews.settings(todo.projectId) : null });
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  });
  // The founder asks for a new review now (after a failure, no quota, or the last round): never an agent.
  router.post("/api/todos/:id/review", async (request, response, next) => {
    try {
      if (request.agentSessionId || request.apiTokenId) return response.status(403).json({ error: "Only a person can ask for a new review." });
      const { source, todo } = await reviewedTask(request);
      if (todo.projectId) assertProjectWritable(request.profile.id, todo.projectId);
      if (!taskReviews || taskReviews.settings(todo.projectId).mode === "off") return response.status(409).json({ error: "The second AI review is off for this project." });
      const session = todo.sessionId ? store.get(todo.sessionId) : null;
      if (!session) return response.status(409).json({ error: "No agent is linked to this task." });
      void taskReviews.onTaskReady({ service: source.todoService, todo, session: { ...session, id: todo.sessionId }, force: true }).catch(() => {});
      response.status(202).json({ ok: true });
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  });

  router.post("/api/todos/:id/comments", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
      const { author, kind } = todoAuthor(request);
      const byAgent = kind === "agent";
      const rawText = String(request.body?.text || "");
      const { correction } = await boardService.settings(request.profile.id);
      const text = correction && !byAgent && rawText.trim() ? await textCorrector.correct(rawText, { context: "comment" }).catch(() => rawText) : rawText;
      const result = await runtime.todoService.addComment(request.params.id, { text, author, authorId: byAgent ? null : request.profile.id, kind: byAgent ? "agent" : "user" });
      if (!byAgent) {
        await todoSeenService.mark(request.profile.id, request.params.id);
      }
      response.status(201).json({ ...result, ...(await todosView(request.profile)) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/todos/:id/comments/:commentId", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
      const result = await runtime.todoService.removeComment(request.params.id, request.params.commentId);
      response.json({ ...result, ...(await todosView(request.profile)) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/todos/:id/move", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
      if (request.body?.beforeId === undefined) await runtime.todoService.move(request.params.id, request.body?.direction);
      else await runtime.todoService.placeBefore(request.params.id, request.body.beforeId || null);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/todos/suggest-emoji", async (request, response, next) => {
    try {
      const name = String(request.query?.name || "").trim();
      if (!name) return response.json({ emoji: "📁" });
      const emoji = await suggestEmojiForFolder(name, localLlm);
      response.json({ emoji });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/todos/folders", async (request, response, next) => {
    try {
      const parentId = request.body?.parentId || null;
      const projectId = request.body?.projectId || null;
      let name = String(request.body?.name || "").trim();
      if (parentId && name && !/^\p{Extended_Pictographic}/u.test(name)) {
        const em = request.body?.emoji || await suggestEmojiForFolder(name, localLlm);
        if (em) name = `${em} ${name}`;
      }
      assertProjectWritable(request.profile.id, projectId);
      const runtime = await todoRuntime(request.profile, { folderId: parentId, projectId });
      await runtime.todoService.addFolder({
        name,
        parentId,
        projectId,
      });
      response.status(201).json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/todos/folders/:id", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { folderId: request.params.id });
      await runtime.todoService.renameFolder(request.params.id, request.body?.name);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  // Sharing a todo folder (and its sub-folders) is reserved to its owner.
  router.put("/api/todos/folders/:id/sharing", async (request, response, next) => {
    try {
      const runtime = await ensureProfileRuntime(request.profile.id);
      const folder = request.params.id !== ROOT_FOLDER ? await runtime.todoService.folder(request.params.id) : null;
      if (!folder) throw Object.assign(new Error("Folder not found."), { statusCode: 404 });
      const sharing = normalizeSharing(request.body?.sharing, { ownerId: request.profile.id, knownProfile: (id) => Boolean(profileService.get(id)) });
      const key = `todo:${request.profile.id}/${folder.id}`;
      const before = await adminShareList();
      if (sharing.mode === "private") await folderSharing.remove(key);
      else await folderSharing.set(key, sharing);
      response.json(await todosView(request.profile));
      announceShares(before);
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/todos/folders/:id", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { folderId: request.params.id });
      // In another profile's list only a sub-folder can be deleted: the shared folder itself stays its owner's.
      if (runtime.profileId !== request.profile.id) {
        const folder = await runtime.todoService.folder(request.params.id);
        const parentOk = folder?.parentId && await todoRuntime(request.profile, { folderId: folder.parentId }).then(() => true, () => false);
        if (!parentOk) return response.status(403).json({ error: "Only the owner can delete this folder." });
      }
      await runtime.todoService.removeFolder(request.params.id);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/todos/:id", async (request, response, next) => {
    try {
      const runtime = await todoRuntime(request.profile, { todoId: request.params.id });
      await runtime.todoService.remove(request.params.id);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  // Columns are one person's board layout: hiding one moves that person's own tasks, never a shared owner's.
  async function moveOwnTodos(profileId, status, nextStatus) {
    const runtime = await ensureProfileRuntime(profileId);
    for (const todo of (await runtime.todoService.list()).todos.filter((item) => item.status === status)) {
      await runtime.todoService.update(todo.id, { status: nextStatus }).catch(swallow("todo.moveColumn"));
    }
  }

  router.post("/api/todos/columns", async (request, response, next) => {
    try {
      const { column } = await boardService.add(request.profile.id, request.body?.name);
      response.status(201).json({ column, ...(await todosView(request.profile)) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/todos/columns/order", async (request, response, next) => {
    try {
      await boardService.reorder(request.profile.id, request.body?.ids);
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/todos/columns/:id", async (request, response, next) => {
    try {
      await boardService.update(request.profile.id, request.params.id, request.body);
      if (request.body?.enabled === false) {
        await moveOwnTodos(request.profile.id, request.params.id, request.params.id === "review" ? "done" : "todo");
      }
      response.json(await todosView(request.profile));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/todos/columns/:id", async (request, response, next) => {
    try {
      const columns = await boardService.remove(request.profile.id, request.params.id);
      // No task is left orphaned: the removed column sends its tasks back to "todo".
      await moveOwnTodos(request.profile.id, request.params.id, "todo");
      response.json({ columns, ...(await todosView(request.profile)) });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

const storageLabel = (profile) => (profile.todoMountUri ? "Markdown · network share" : "Markdown · local file");

// A rewritten comment list may drop or reword comments, never change who wrote them or when; new entries go to the caller.
function keepCommentAuthors(existing, incoming, caller) {
  const byId = new Map(existing.map((comment) => [comment.id, comment]));
  return incoming.filter((comment) => comment && typeof comment.text === "string").map((comment) => {
    const known = typeof comment.id === "string" ? byId.get(comment.id) : null;
    if (known) return { ...known, text: comment.text };
    return { text: comment.text, ...(caller.author ? { author: caller.author } : {}), ...(caller.kind === "user" && caller.authorId ? { authorId: caller.authorId } : {}), kind: caller.kind };
  });
}
