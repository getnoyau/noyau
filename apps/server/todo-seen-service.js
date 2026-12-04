// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

// Read markers per profile: what the user has already seen on each task.
export class TodoSeenService {
  constructor({ file = null } = {}) {
    this.file = file ? path.resolve(file) : null;
    this.queue = Promise.resolve();
    this.cache = null;
    this.version = 0;
  }

  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async read() {
    if (this.cache) return this.cache;
    if (!this.file) {
      this.cache = {};
      return this.cache;
    }
    try {
      const parsed = await readJsonFile(this.file, {});
      this.cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  async write(state) {
    this.cache = state;
    this.version += 1;
    if (!this.file) return;
    try {
      await writeJsonAtomic(this.file, state, { newline: false, mode: 0o644 });
    } catch (error) {
      console.error(`TodoSeenService write error: ${error.message}`);
    }
  }

  async seen(profileId) {
    return this.enqueue(async () => (await this.read())[profileId] || {});
  }

  // Some tasks carry timestamps newer than the clock (import, manual entry):
  // marked at least at their latest trace, otherwise the badge never goes out.
  stampFor(todo, now = new Date().toISOString()) {
    const latestComment = (todo.comments || []).reduce((latest, comment) => (comment.createdAt > latest ? comment.createdAt : latest), "");
    return [now, todo.activityAt || "", latestComment].reduce((latest, value) => (value > latest ? value : latest), "");
  }

  async markTodos(profileId, todos) {
    return this.enqueue(async () => {
      const now = new Date().toISOString();
      const state = await this.read();
      const profile = { ...(state[profileId] || {}) };
      for (const todo of todos) profile[todo.id] = this.stampFor(todo, now);
      const next = { ...state, [profileId]: profile };
      await this.write(next);
      return profile;
    });
  }

  async mark(profileId, todoIds, at = new Date().toISOString()) {
    return this.enqueue(async () => {
      const state = await this.read();
      const profile = { ...(state[profileId] || {}) };
      for (const id of Array.isArray(todoIds) ? todoIds : [todoIds]) if (id) profile[id] = at;
      const next = { ...state, [profileId]: profile };
      await this.write(next);
      return profile;
    });
  }

  // A profile's first pass: everything already there counts as seen, otherwise everything would blink at once.
  async bootstrap(profileId, todos) {
    const state = await this.read();
    if (state[profileId]) return state[profileId];
    return this.markTodos(profileId, todos);
  }

  count(todo, seenAt) {
    // Only news brought by an AI / an agent (task or comment).
    // The user's own additions or comments trigger no notification.
    const isAgentTodo = todo.kind === "agent" || todo.authorKind === "agent";
    const todoUnread = isAgentTodo && (!seenAt || (todo.createdAt && todo.createdAt > seenAt)) ? 1 : 0;
    const comments = (todo.comments || []).filter(
      (comment) => (comment.kind === "agent" || comment.authorKind === "agent") && (!seenAt || (comment.createdAt && comment.createdAt > seenAt))
    ).length;
    return todoUnread + comments;
  }

  decorate(todos, seen) {
    return todos.map((todo) => ({ ...todo, unread: this.count(todo, seen[todo.id]), seenAt: seen[todo.id] || null }));
  }
}
