// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// A message to an agent that was archived for inactivity brings it back. One a person or its creator closed stays closed.
import { resolveAgentTarget } from "../../../packages/shared/agent-target.js";
import { logEvent } from "../observability.js";
import { INACTIVE_REASON } from "./agent-auto-archive.js";

/** @param {any} item */
const idsOf = (item) => [item.id, item.agentId, ...(item.agentAliases || [])].filter(Boolean);

export class AgentRevival {
  /**
   * authorize(profileId, archived) throws when its owner may no longer launch it there.
   * @param {{ archives: any, store: any, tmux: any, authorize: (profileId: string, archived: any) => void, projectName?: (id: string) => string | null }} deps
   */
  constructor({ archives, store, tmux, authorize, projectName = () => null }) {
    this.archives = archives;
    this.store = store;
    this.tmux = tmux;
    this.authorize = authorize;
    this.projectName = projectName;
    /** @type {Map<string, Promise<string>>} */ this.pending = new Map();
  }

  /**
   * The archived agent a message names, by the same rules as a live one (exact ID, or exact and unique name).
   * Without an account (Noyau itself writes), only an ID counts.
   * @param {string} query @param {{ profileId?: string | null, callerSessionId?: string | null, project?: string | null }} [scope]
   */
  async find(query, { profileId = null, callerSessionId = null, project = null } = {}) {
    const archived = (await this.archives.list({ profileId })).filter((item) => item.reason === INACTIVE_REASON && item.profileId);
    const byId = archived.find((item) => idsOf(item).includes(query));
    if (byId || !profileId || /^noyau-/i.test(query)) return byId || null;
    const caller = callerSessionId ? this.store.get(callerSessionId) : null;
    const candidates = archived.map((item) => ({ id: item.agentId || item.id, sessionId: item.id, aliases: item.agentAliases || [], name: item.name, projectId: item.projectId, projectName: item.projectId ? this.projectName(item.projectId) : null }));
    try {
      const { sessionId } = resolveAgentTarget(candidates, query, { callerProjectId: caller ? caller.projectId || null : undefined, project });
      return archived.find((item) => item.id === sessionId);
    }
    catch (error) {
      // Several archived agents of that name: the sender has to choose. Not found: the first refusal says it better.
      if (/** @type {any} */ (error).statusCode === 409) throw error;
      return null;
    }
  }

  /** The live session of an agent known by an earlier id, brought back if it was archived for inactivity. @param {string} id @param {{ profileId?: string | null }} [scope] @returns {Promise<string | null>} */
  async revive(id, { profileId = null } = {}) {
    const live = await this.#successor(id, profileId);
    if (live) return live;
    const item = await this.find(id, { profileId });
    // Another message may have brought it back while the archives were read.
    return item ? this.restore(item) : this.#successor(id, profileId);
  }

  async #successor(id, profileId) {
    for (const [sessionId, entry] of Object.entries(this.store.all())) {
      if (sessionId === id || (profileId && entry.profileId !== profileId) || !idsOf({ ...entry, id: sessionId }).includes(id)) continue;
      if (await this.tmux.exists(sessionId)) return sessionId;
    }
    return null;
  }

  /** Two messages at once bring it back once. @param {any} item @returns {Promise<string>} */
  restore(item) {
    const running = this.pending.get(item.id);
    if (running) return running;
    const restored = this.#restore(item).finally(() => this.pending.delete(item.id));
    this.pending.set(item.id, restored);
    return restored;
  }

  async #restore(item) {
    const session = await this.archives.restore(item.id, { tmux: this.tmux, profileId: item.profileId, authorize: (archived) => this.authorize(item.profileId, archived) });
    // What is sent next waits for its CLI, as for an agent that wakes up.
    this.tmux.markStarting(session.id);
    logEvent("info", "agent_revived", { sessionId: session.id, archivedId: item.id });
    return session.id;
  }
}
