// SPDX-License-Identifier: AGPL-3.0-only
// An agent prepares a change of its project's settings; its owner applies it with one tap on a card in the conversation.
// The card shows what the server worked out, never the agent's words, and the tap applies that and nothing else.
import crypto from "node:crypto";
import { ApprovalQueue } from "./approval-queue.js";
import { SessionStore } from "./session-store.js";

const HOUR_MS = 60 * 60_000;
// The effect is worked out again at the tap, so a card can wait for a day's work to end.
const REQUEST_TTL_MS = 12 * HOUR_MS;
const MAX_CARDS_PER_HOUR = 6;
// Without a message from the owner this recent, the card says the request may come from elsewhere.
const RECENT_MESSAGE_MS = HOUR_MS;
const MESSAGE_LIFE_MS = 90 * 24 * HOUR_MS;
const AGENT_STATUS = { pending: "waiting", running: "waiting", done: "allowed", denied: "refused", failed: "failed", expired: "expired", replaced: "replaced" };

const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const digestOf = (project, kind, effect) => crypto.createHash("sha256").update(JSON.stringify([project.id, project.name, kind, effect])).digest("hex");

export class ChangeRequests extends ApprovalQueue {
  // kinds: { id: { read(input) -> args, describe(projectId, profileId), plan(projectId, args, { profileId }) -> effect,
  //   apply(projectId, args, { profileId, by, shown, isExpected, language }) -> { open } | undefined } }. The closed list of what can be asked: full autonomy, permissions,
  //   screen control, the vault, members, sign-in and payments never get a kind.
  // agentProject(profileId, agentId) -> { id, name } of a project this account owns, or throws.
  // agentKey(agentId): the agent's lasting id, which a move to another engine or account keeps.
  constructor({ file, kinds, agentProject, agentKey = (id) => id, personName = () => "", audit = async () => {}, notify = async () => {}, now }) {
    super({ prefix: "chg", ttlMs: REQUEST_TTL_MS, now });
    Object.assign(this, { kinds: new Map(Object.entries(kinds)), agentProject, agentKey, personName, audit, notify });
    this.store = new SessionStore(file);
    this.made = new Map();
  }

  async load() {
    await this.store.load();
    return this;
  }

  kindOf(id) {
    const kind = this.kinds.get(String(id || ""));
    if (!kind) throw fail(`This cannot be asked this way. An agent can ask to change: ${[...this.kinds.keys()].join(", ")}.`, 404, "unknown-kind");
    return kind;
  }

  async describe(profileId, agentId) {
    const project = this.agentProject(profileId, agentId);
    return {
      project,
      changes: await Promise.all([...this.kinds].map(async ([kind, { describe }]) => ({
        kind, isRefused: this.isRefused(profileId, project.id, kind, agentId), now: await describe.call(this.kinds.get(kind), project.id, profileId),
      }))),
    };
  }

  async request(profileId, agent, { kind: kindId, change }) {
    const kind = this.kindOf(kindId);
    const { id, name } = this.agentProject(profileId, agent.id);
    const project = { id, name };
    const args = kind.read(change);
    const effect = await kind.plan(project.id, args, { profileId });
    const digest = digestOf(project, kindId, effect);
    // After the plan: a refusal given while it was worked out counts.
    if (this.isRefused(profileId, project.id, kindId, agent.id)) throw fail("Your owner refused this change. Do not ask again until they write to you in this conversation.", 403, "refused");
    this.prune();
    const waiting = [...this.approvals.values()].filter((item) => item.profileId === profileId && item.agent.id === agent.id && item.kind === kindId && ["pending", "running"].includes(item.status));
    const same = waiting.find((item) => item.digest === digest);
    if (same) return this.agentView(same);
    if (waiting.some((item) => item.status === "running")) throw fail("Your owner is answering your earlier request. Ask again in a moment.", 409, "answering");
    this.count(agent.id);
    for (const item of waiting) this.settle(item, { status: "replaced", args: null });
    const approval = this.add(profileId, { args, agent, project, kind: kindId, effect, digest, isOutdated: false, isUnprompted: !this.hasRecentMessage(agent.id) });
    await this.record(approval, "asked");
    await this.notify(profileId, {
      kind: "agent", title: `${agent.name} needs your OK`, body: `A change of settings in ${project.name} waits for your answer.`,
      group: `change-request-${approval.id}`, url: `/?session=${encodeURIComponent(agent.id)}`,
    }).catch(() => {});
    return this.agentView(approval);
  }

  count(agentId) {
    const since = this.now() - HOUR_MS;
    for (const [id, times] of this.made) if (times.at(-1) <= since) this.made.delete(id);
    const recent = (this.made.get(agentId) || []).filter((at) => at > since);
    if (recent.length >= MAX_CARDS_PER_HOUR) throw fail("Too many requests in an hour. Wait for your owner.", 429, "too-many-requests");
    this.made.set(agentId, [...recent, this.now()]);
  }

  // --- The owner's own messages: what lifts a refusal, and what tells a request from an automatic one ---

  // Called for a message a signed-in person sent in the agent's conversation, never for another agent's or an automation's.
  async personWrote(agentId) {
    const since = this.now() - MESSAGE_LIFE_MS;
    const messages = Object.entries(this.store.get("messages") || {}).filter(([, at]) => at > since);
    await this.store.set("messages", { ...Object.fromEntries(messages), [this.agentKey(agentId)]: this.now() });
  }

  lastMessageAt(agentId) { return this.store.get("messages")?.[this.agentKey(agentId)] || 0; }
  hasRecentMessage(agentId) { return this.now() - this.lastMessageAt(agentId) < RECENT_MESSAGE_MS; }

  refusalKey(profileId, projectId, kindId) { return JSON.stringify([profileId, projectId, kindId]); }
  // For every agent of the project: a second one cannot ask again what the first was refused.
  isRefused(profileId, projectId, kindId, agentId) {
    const at = this.store.get("refused")?.[this.refusalKey(profileId, projectId, kindId)];
    return Boolean(at) && this.lastMessageAt(agentId) <= at;
  }

  // --- The owner's answer ---

  // digest: what the card showed when it was tapped. Another one is never applied.
  async decide(profileId, id, isAllowed, { digest = "", language = "" } = {}) {
    const approval = this.get(profileId, id);
    if (isAllowed && approval.status === "pending" && digest !== approval.digest) throw this.outdated();
    if (!isAllowed && approval.status === "pending") await this.store.set("refused", { ...this.store.get("refused"), [this.refusalKey(profileId, approval.project.id, approval.kind)]: this.now() });
    if (isAllowed) approval.language = language;
    const view = await super.decide(profileId, id, isAllowed);
    await this.record(approval, { done: "allowed", denied: "refused" }[view.status] || "failed");
    return view;
  }

  outdated() { return Object.assign(fail("This setting changed since the request. Read the card again.", 409, "outdated"), { keepPending: true }); }

  async perform(approval) {
    const { args, profileId, agent, kind, language } = approval;
    const { id, name } = this.agentProject(profileId, agent.id);
    if (id !== approval.project.id) throw fail("The agent changed project since it asked.", 409, "project-changed");
    const project = { id, name };
    try {
      return await this.kindOf(kind).apply(id, args, { profileId, language, shown: approval.effect, by: this.personName(profileId), isExpected: (effect) => digestOf(project, kind, effect) === approval.digest });
    } catch (error) {
      // Someone made the same change meanwhile: what was asked is what the project has.
      if (error.code === "nothing-to-change") return {};
      if (error.code !== "outdated") throw error;
      Object.assign(approval, { project, effect: error.effect, digest: digestOf(project, kind, error.effect), isOutdated: true });
      throw this.outdated();
    }
  }

  record({ profileId, kind, project, agent, effect, error }, outcome) {
    return this.audit(profileId, "settings.change-request", project.id, { outcome, kind, agent: agent.name, agentId: agent.id, effect, ...(error ? { error } : {}) });
  }

  agentView({ id, status, kind, project, effect, error, expiresAt }) {
    return { id, status: AGENT_STATUS[status], kind, project: project.id, effect, ...(error ? { error } : {}), expiresAt };
  }

  // An agent follows its own requests only.
  async waitAsAgent(profileId, agentId, id, waitMs) {
    if (this.get(profileId, id).agent.id !== agentId) throw fail("Approval not found.", 404, "not-found");
    return this.agentView(await this.wait(profileId, id, waitMs));
  }
}
