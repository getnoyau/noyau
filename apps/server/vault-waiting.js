// SPDX-License-Identifier: AGPL-3.0-only
// Work stopped by a locked vault: the owner gets one request for all of it, and it goes on once the vault is open.
const HOUR = 60 * 60_000;
export const FIRST_REMINDER_MS = 4 * HOUR;
export const NEXT_REMINDER_MS = 24 * HOUR;
// The request and two reminders; after that, only new work asks again.
const ASKS = 3;

export class VaultWaiting {
  constructor({ ownerOf, ask, resume, isProject = () => true, isAgent = () => true, hasWork = () => true, now = () => Date.now() }) {
    Object.assign(this, { ownerOf, ask, resume, isProject, isAgent, hasWork, now });
    this.scopes = new Map();
    this.asked = new Map();
  }

  add(scope, { agentId = null } = {}) {
    const agents = this.scopes.get(scope) || new Set();
    if (agentId) agents.add(agentId);
    this.scopes.set(scope, agents);
    const owner = this.ownerOf(scope);
    const asked = this.asked.get(owner);
    if (!asked) return this.send(owner, scope, 1);
    if (asked.count < ASKS) return;
    asked.isDue = true;
    if (this.now() - asked.at >= NEXT_REMINDER_MS) this.send(owner, scope, ASKS);
  }

  send(owner, scope, count) {
    this.asked.set(owner, { at: this.now(), count, isDue: false });
    this.ask(owner, scope);
  }

  // Forgets deleted projects, gone agents and vaults nothing waits for any more.
  prune() {
    for (const [scope, agents] of this.scopes) {
      for (const id of agents) if (!this.isAgent(id)) agents.delete(id);
      if (!this.isProject(scope) || (!agents.size && !this.hasWork(scope))) this.scopes.delete(scope);
    }
    for (const owner of this.asked.keys()) if (!this.waitingScope(owner)) this.asked.delete(owner);
  }

  waitingScope(owner) {
    return [...this.scopes.keys()].find((scope) => this.ownerOf(scope) === owner);
  }

  // A request that was missed must not leave the work waiting for ever, nor come back every day.
  remind() {
    this.prune();
    for (const [owner, asked] of this.asked) {
      if (asked.count >= ASKS && !asked.isDue) continue;
      if (this.now() - asked.at < (asked.count === 1 ? FIRST_REMINDER_MS : NEXT_REMINDER_MS)) continue;
      this.send(owner, this.waitingScope(owner), Math.min(asked.count + 1, ASKS));
    }
  }

  // The vault of `scope` has just been unlocked. Another vault of this owner that still waits keeps its reminder.
  opened(scope) {
    const owner = this.ownerOf(scope);
    const agents = this.scopes.get(scope);
    this.scopes.delete(scope);
    if (this.waitingScope(owner)) this.asked.set(owner, { at: this.now(), count: 1, isDue: false });
    else this.asked.delete(owner);
    this.resume(scope, [...(agents || [])]);
  }
}
