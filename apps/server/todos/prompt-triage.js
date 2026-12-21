// SPDX-License-Identifier: AGPL-3.0-only
import { autoCloseCandidates, finishedTodos } from "../todo-autoclose.js";
import { taskStatuses } from "../board-service.js";
import { logEvent } from "../observability.js";
import { findDuplicate, isOpen as todoOpen, ticketType } from "../task-lifecycle.js";

// The same request can arrive through the agent's prompt hook and through Noyau's composer.
const TRIAGE_MEMORY_MS = 5 * 60_000;
const TRIAGE_KEY_CHARS = 400;
export const MAX_TRIAGE_PROMPT_CHARS = 12_000;
const DUPLICATE_COMMENT_CHARS = 220;
const ORIGINAL_PROMPT_COMMENT_CHARS = 300;
const DUPLICATE_SEARCH_CHARS = 300;
// An agent often ends several turns in a row: its replies are checked together once it has been quiet this long.
const TURN_CHECK_QUIET_MS = 5 * 60_000;
// Same limit as the check itself, so no held reply is cut.
const TURN_CHECK_MAX_CHARS = 8000;
const DEFAULT_AUTHOR = "Utilisateur";

const todoTitleKey = (value) => String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const sameTodoTitle = (left, right) => { const a = todoTitleKey(left); const b = todoTitleKey(right); return Boolean(a) && a === b; };

// Triage of a user request by the local model: it creates the task or comments the existing one, in the background.
export class PromptTriage {
  constructor({ store, projects, profileService, todoTriage, backgroundTasks, boardService, todosView, todoRuntime, taskLifecycle, projectTaskSettings, primaryProfileId, aiFetch, turnCheckQuietMs = TURN_CHECK_QUIET_MS }) {
    Object.assign(this, { store, projects, profileService, todoTriage, backgroundTasks, boardService, todosView, todoRuntime, taskLifecycle, projectTaskSettings, primaryProfileId, aiFetch, turnCheckQuietMs });
    this.heldTurns = new Map();
    this.triagedPrompts = new Map();
  }

  alreadyTriaged(sessionId, text) {
    const key = `${sessionId || ""}:${text.replace(/\s+/g, " ").trim().slice(0, TRIAGE_KEY_CHARS)}`;
    const now = Date.now();
    for (const [entry, at] of this.triagedPrompts) if (now - at > TRIAGE_MEMORY_MS) this.triagedPrompts.delete(entry);
    if (this.triagedPrompts.has(key)) return true;
    this.triagedPrompts.set(key, now);
    return false;
  }

  // Whatever leaves Noyau's composer counts as a request, for any agent: Codex and Antigravity have no prompt hook.
  trackComposerPrompt(sessionId, profileId, text) {
    const session = this.store.get(sessionId);
    if (!session || session.assistant === "shell" || session.todoTracking === false) return;
    const projectId = session.projectId || null;
    if (projectId && this.projects.get(projectId)?.todoTracking === false) return;
    const clean = String(text || "").trim();
    if (!clean || clean.startsWith("/") || clean.length > MAX_TRIAGE_PROMPT_CHARS) return;
    if (this.alreadyTriaged(projectId || sessionId, clean)) return;
    this.queue(this.profileService.resolve(profileId), clean, projectId, sessionId);
  }

  // End of a turn: the session's in-progress tasks follow its git changes; a reply that declares delivered work
  // moves a linked task to review and only proposes closing an unlinked one (never closes it).
  async settleTurnTodos(sessionId, metadata, reply) {
    if (metadata?.todoTracking === false || (metadata?.projectId && this.projects.get(metadata.projectId)?.todoTracking === false)) return;
    const moved = new Set((await this.taskLifecycle.onTurnEnd(sessionId, metadata)).map((item) => item.id));
    if (!metadata?.projectId || !reply) return;
    this.holdTurnCheck(sessionId, metadata, String(reply), moved);
  }

  holdTurnCheck(sessionId, metadata, reply, moved) {
    const held = this.heldTurns.get(sessionId);
    if (held) clearTimeout(held.timer);
    const fits = held && held.reply.length + reply.length + 2 <= TURN_CHECK_MAX_CHARS;
    if (held && !fits) this.checkHeldTurns(sessionId);
    const next = fits
      ? { metadata, reply: `${held.reply}\n\n${reply}`, moved: new Set([...held.moved, ...moved]) }
      : { metadata, reply, moved };
    next.timer = setTimeout(() => this.checkHeldTurns(sessionId), this.turnCheckQuietMs);
    next.timer.unref?.();
    this.heldTurns.set(sessionId, next);
  }

  checkHeldTurns(sessionId) {
    const held = this.heldTurns.get(sessionId);
    this.heldTurns.delete(sessionId);
    return this.proposeFinishedTodos(sessionId, held).catch((error) => logEvent("warn", "agent_turn_todos_failed", { sessionId, message: error.message }));
  }

  async proposeFinishedTodos(sessionId, { metadata, reply, moved }) {
    const profile = this.profileService.resolve(metadata.profileId || this.primaryProfileId);
    const view = await this.todosView(profile);
    const candidates = autoCloseCandidates(view.todos.filter((todo) => !moved.has(todo.id) && (!todo.sessionId || todo.sessionId === sessionId)), metadata.projectId);
    const finished = await finishedTodos({ todos: candidates, reply, fetchImpl: this.aiFetch }).catch(() => []);
    for (const { id, evidence } of finished) {
      const todo = candidates.find((item) => item.id === id);
      const runtime = await this.todoRuntime(profile, { todoId: id });
      if (todo?.sessionId === sessionId) {
        const { review } = taskStatuses(await this.boardService.settings(runtime.profileId));
        await runtime.todoService.addComment(id, { text: `Reported as delivered at the end of the turn: ${evidence}`, author: metadata.name || "Agent", kind: "agent" });
        if (review) await runtime.todoService.update(id, { status: review });
      } else {
        await runtime.todoService.update(id, { proposal: { kind: "done", evidence, by: metadata.name || "Agent" } });
      }
    }
  }

  // The local model decides, Noyau writes the task. Applies to every agent.
  queue(profile, text, projectId, sessionId = null) {
    return this.todoTriage.enqueue(() => this.triage(profile, text, projectId, sessionId))
      .catch((error) => console.warn(`Tri to-do impossible: ${error.message}`));
  }

  async triage(profile, text, projectId, sessionId) {
    // The local model timing out on every prompt: skipped while it backs off, instead of one failure per prompt.
    if (!projectId || !this.backgroundTasks.ready("todo-triage")) { if (projectId) this.backgroundTasks.state("todo-triage").skipped += 1; return; }
    try {
      const view = await this.todosView(profile);
      const rootFolder = view.folders.find((item) => item.projectId === projectId && !item.parentId);
      if (!rootFolder) throw new Error("Project folder not found.");
      const candidateFolders = view.folders.filter((folder) => folder.parentId === rootFolder.id || (folder.projectId === projectId && folder.id !== rootFolder.id));
      const scoped = view.todos.filter((todo) => todo.projectId === projectId || todo.folderId === rootFolder.id || candidateFolders.some((folder) => folder.id === todo.folderId));
      let verdict;
      try { verdict = await this.todoTriage.triage(text, scoped, candidateFolders); }
      catch (error) { this.backgroundTasks.fail("todo-triage", error); return; }
      this.backgroundTasks.succeed("todo-triage");
      if (!verdict.follow) return;
      markDuplicate(verdict, scoped, text, projectId);
      const session = sessionId ? this.store.get(sessionId) : null;
      const agentSession = session && session.assistant !== "shell" && !session.archived ? sessionId : null;
      const targetFolderId = targetFolder(verdict, candidateFolders) || rootFolder.id;
      if (verdict.duplicate) await this.commentDuplicate(profile, verdict.duplicate, text, agentSession);
      else await this.addTask(profile, verdict, text, { projectId, targetFolderId, agentSession });
    } catch (error) {
      console.warn(`Tri to-do impossible: ${error.message}`);
    }
  }

  async commentDuplicate(profile, duplicate, text, agentSession) {
    const runtime = await this.todoRuntime(profile, { todoId: duplicate.id });
    await runtime.todoService.addComment(duplicate.id, { text: text.slice(0, DUPLICATE_COMMENT_CHARS), author: profile?.name || DEFAULT_AUTHOR, kind: "user" });
    const existing = (await runtime.todoService.list()).todos.find((todo) => todo.id === duplicate.id);
    // The founder asked this agent again: it works on that task now, unless another live agent already holds it.
    const holder = existing?.sessionId && existing.sessionId !== agentSession ? this.store.get(existing.sessionId) : null;
    if (agentSession && existing && todoOpen(existing) && !(holder && !holder.archived)) await this.taskLifecycle.take(runtime.todoService, runtime.profileId, existing, agentSession);
  }

  async addTask(profile, verdict, text, { projectId, targetFolderId, agentSession }) {
    const runtime = await this.todoRuntime(profile, { folderId: targetFolderId, projectId });
    const author = profile?.name || DEFAULT_AUTHOR;
    const isTicket = this.projectTaskSettings(projectId).mode === "tickets";
    const added = await runtime.todoService.add({
      text: verdict.title,
      folderId: targetFolderId,
      projectId,
      status: "todo",
      kind: "user",
      author,
      priority: verdict.priority || "medium",
      links: { ...(agentSession ? { sessionId: agentSession } : {}), ...(isTicket ? { type: ticketType(verdict.type) } : {}) },
    });
    if (agentSession && added?.todo) await this.taskLifecycle.take(runtime.todoService, runtime.profileId, added.todo, agentSession);
    if (added?.todo?.id && text.trim().toLowerCase() !== verdict.title.trim().toLowerCase()) {
      await runtime.todoService.addComment(added.todo.id, { text: text.slice(0, ORIGINAL_PROMPT_COMMENT_CHARS), author, kind: "user" });
    }
  }
}

// Same title as an open task of the project: comment that one, never a duplicate on every pass.
export function markDuplicate(verdict, scoped, text, projectId) {
  if (verdict.duplicate || !verdict.title) return verdict;
  const inProject = scoped.map((todo) => ({ ...todo, projectId }));
  const same = scoped.find((todo) => todo.status !== "done" && !todo.completed && sameTodoTitle(todo.text, verdict.title))
    || findDuplicate(verdict.title, inProject, { projectId })
    || findDuplicate(text.slice(0, DUPLICATE_SEARCH_CHARS), inProject, { projectId });
  if (same) verdict.duplicate = { id: same.id, text: same.text };
  return verdict;
}

// Sub-folder named by the model (id, exact or partial name), if any.
function targetFolder(verdict, candidateFolders) {
  if (!verdict.folderTarget || !candidateFolders.length) return null;
  const needle = verdict.folderTarget.toLowerCase();
  const matched = candidateFolders.find((folder) => folder.id === verdict.folderTarget
    || folder.name.toLowerCase() === needle
    || folder.name.toLowerCase().includes(needle)
    || needle.includes(folder.name.toLowerCase()));
  return matched?.id || null;
}
