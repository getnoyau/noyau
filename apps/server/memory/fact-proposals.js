// SPDX-License-Identifier: AGPL-3.0-only
// Facts proposed by the one-time sort of old notes. Nothing here reaches an agent: a proposal becomes a project fact only
// when the person whose notes it comes from accepts it. An answered proposal stays on file.
import path from "node:path";
import { publicError } from "../http-error.js";
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

const PROJECT_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const isStore = (value) => Array.isArray(value?.items);

export class FactProposals {
  constructor({ root, facts, now = () => Date.now() }) {
    Object.assign(this, { root, facts, now });
    this.queues = new Map();
  }

  file(projectId) {
    if (!PROJECT_ID.test(String(projectId || ""))) throw publicError("memory-project-missing", "This project does not exist.", 404);
    return path.join(this.root, "proposals", `${projectId}.json`);
  }

  async load(projectId) {
    const data = await readJsonFile(this.file(projectId), null);
    return isStore(data) ? data : { version: 1, items: [] };
  }

  // Notes belong to a profile: so do the proposals drawn from them.
  async pending(projectId, profileId) {
    return (await this.load(projectId)).items.filter((item) => item.status === "pending" && item.profileId === profileId);
  }

  // One change at a time per project: two clicks never create two facts.
  change(projectId, work) {
    const file = this.file(projectId);
    const operation = (this.queues.get(projectId) || Promise.resolve()).catch(() => {}).then(async () => {
      const data = await this.load(projectId);
      const result = await work(data);
      await writeJsonAtomic(file, data, { dirMode: 0o700 });
      return result;
    });
    const tail = operation.catch(() => {});
    this.queues.set(projectId, tail);
    void tail.then(() => { if (this.queues.get(projectId) === tail) this.queues.delete(projectId); });
    return operation;
  }

  /** Adds the proposals of a sort. One already on file, answered or not, is left as it is. */
  add(projectId, items) {
    return this.change(projectId, (data) => {
      const known = new Set(data.items.map((item) => item.id));
      const fresh = items.filter((item) => !known.has(item.id));
      data.items.push(...fresh.map((item) => ({ ...item, status: "pending" })));
      return { added: fresh.length };
    });
  }

  /** edits: the key, kind or text the person changed before accepting, and `replaces`, the id of the fact they saw it replace. caller must be a person. */
  decide(projectId, id, isAccepted, caller, edits = {}) {
    if (!caller.isPerson) throw publicError("memory-person-only", "Only a person signed in to Noyau can do this.", 403);
    return this.change(projectId, async (data) => {
      const item = data.items.find((candidate) => candidate.id === id && candidate.profileId === caller.profileId);
      if (!item) throw publicError("memory-proposal-not-found", "Proposal not found.", 404);
      if (item.status !== "pending") throw publicError("memory-proposal-answered", "This proposal was already answered.", 409);
      const fact = isAccepted ? (await this.facts.set(projectId, { key: edits.key ?? item.key, kind: edits.kind ?? item.kind, text: edits.text ?? item.text, replaces: edits.replaces }, caller)).fact : null;
      Object.assign(item, { status: isAccepted ? "accepted" : "refused", answeredAt: new Date(this.now()).toISOString(), factId: fact?.id || null });
      return { status: item.status, fact };
    });
  }
}
