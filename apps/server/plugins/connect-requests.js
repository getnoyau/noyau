// SPDX-License-Identifier: AGPL-3.0-only
// An agent asks to connect a service of a catalogue plugin with a value of its project's vault. Its owner decides on a card in
// the conversation; on Allow the server reads the vault and hands the value to the plugin. The agent only learns the outcome.
import { SECRET_ACCESS_COMMAND } from "../agent-guardrails.js";
import { ApprovalQueue } from "../approval-queue.js";

const MAX_PENDING_PER_AGENT = 5;
const AGENT_STATUS = { pending: "waiting", running: "waiting", done: "allowed", denied: "refused", failed: "failed", expired: "expired" };

const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });

export class ConnectRequests extends ApprovalQueue {
  // agentProject(profileId, agentId) -> { id, name, scope, isProtected } of a project this account owns, or throws.
  // visibleProjects(profileId) -> [{ id, name }] this account, and so its agents, can see.
  constructor({ plugins, vault, agentProject, visibleProjects, canUseVault, isAdmin, audit = async () => {}, notify = async () => {}, now }) {
    super({ prefix: "pcon", now });
    Object.assign(this, { plugins, vault, agentProject, visibleProjects, canUseVault, isAdmin, audit, notify });
  }

  // `project`: the one project the plugin should keep this connection for, by id or exact name. Without it, the plugin decides.
  async request(profileId, agent, { plugin: pluginId, service: serviceId, entry: entryRef, secret, project = null }) {
    const target = this.target(profileId, agent.id, pluginId, serviceId);
    const forProject = project === null ? null : this.projectFor(profileId, project, target.connection);
    const entry = await this.vaultEntry(target.project, entryRef, secret);
    const args = { entry: entry.ref, secret, scope: target.project.scope, version: target.version, route: target.connection.route, field: target.connection.field, forProject: forProject?.id || null };
    this.prune();
    const pending = [...this.approvals.values()].filter((item) => item.profileId === profileId && item.agent.id === agent.id && item.status === "pending");
    const same = pending.find((item) => item.plugin.id === pluginId && item.service.id === serviceId && JSON.stringify(item.args) === JSON.stringify(args));
    if (same) return this.agentView(same);
    if (pending.length >= MAX_PENDING_PER_AGENT) throw fail("Too many requests are waiting for your owner. Wait for an answer first.", 429, "too-many-requests");
    const approval = this.add(profileId, {
      args, agent: { id: agent.id, name: agent.name }, plugin: { id: pluginId, name: target.name }, service: { id: serviceId, title: target.connection.title },
      project: { id: target.project.id, name: target.project.name }, forProject, entry: entry.service, secret,
    });
    await this.audit(profileId, "plugin.connect.request", pluginId, this.auditDetails(approval));
    await this.notify(profileId, {
      kind: "agent", title: `${agent.name} needs your OK`, body: `Connect ${target.connection.title} in ${target.name}${forProject ? ` for the project ${forProject.name}` : ""} with "${entry.service} · ${secret}" from the vault of ${target.project.name}.`,
      group: `plugin-connect-${approval.id}`, url: `/?session=${encodeURIComponent(agent.id)}`,
    }).catch(() => {});
    return this.agentView(approval);
  }

  // Checked when the agent asks, and again when its owner allows: a right taken back in between counts.
  target(profileId, agentId, pluginId, serviceId) {
    if (!this.canUseVault(profileId)) throw fail("The vault is for administrators or accounts they allow.", 403, "grant-required");
    const project = this.agentProject(profileId, agentId);
    if (project.isProtected) throw fail(`This project protects its secrets: ask the owner first with ${SECRET_ACCESS_COMMAND}`, 403, "secrets-protected");
    const state = this.plugins.state(pluginId);
    const manifest = this.plugins.entry(pluginId)?.manifest;
    if (!state?.installed || !manifest) throw fail("This plugin is not installed.", 404, "not-installed");
    if (state.source?.kind !== "registry") throw fail("This plugin does not come from the Noyau catalogue: only your owner can connect its services.", 403, "not-catalogue");
    if (!this.plugins.availableTo(pluginId, { admin: this.isAdmin(profileId) })) throw fail("This plugin is turned off, or not available to your owner.", 409, "plugin-disabled");
    const connections = manifest.contributes.connections || [];
    const connection = connections.find((item) => item.id === serviceId);
    if (!connection) throw fail(connections.length ? `Unknown service. ${manifest.name} connects: ${connections.map((item) => item.id).join(", ")}.` : `${manifest.name} does not let agents connect its services yet.`, 404, "unknown-service");
    return { project, name: manifest.name, version: manifest.version, connection };
  }

  // Exact id or name only: a key must never go to a project that merely looks like the one asked for. A hidden project reads as unknown.
  projectFor(profileId, ref, connection) {
    const wanted = String(ref).trim();
    const projects = this.visibleProjects(profileId);
    const byId = projects.find((item) => item.id === wanted);
    const matches = byId ? [byId] : projects.filter((item) => wanted && item.name.trim().toLowerCase() === wanted.toLowerCase());
    if (!matches.length) throw fail("Project not found. Give its id or its exact name.", 404, "unknown-project");
    if (matches.length > 1) throw fail("Several projects have this name. Give the id of the project.", 409, "ambiguous-project");
    if (connection.field === "project") throw fail("This plugin cannot connect this service for one project.", 409, "project-unsupported");
    return { id: matches[0].id, name: matches[0].name };
  }

  async vaultEntry(project, ref, secret) {
    const { entries } = await this.vault.names(project.scope);
    const wanted = String(ref || "");
    const entry = entries.find((item) => item.id === wanted) || entries.find((item) => item.service.toLowerCase() === wanted.toLowerCase());
    if (!entry) throw fail("No entry with this name in this project's vault. List them with vault list.", 404, "unknown-entry");
    if (!entry.secrets.includes(secret)) throw fail(`This entry has no secret with this name. It has: ${entry.secrets.join(", ") || "none"}.`, 404, "unknown-secret");
    if (entry.missing.includes(secret)) throw fail("This secret has no value yet. Your owner fills it in the project's vault.", 409, "empty-secret");
    // An entry saved while the vault was locked gets its final id when the vault opens: only its name lasts.
    return { ref: entry.pending ? entry.service : entry.id, service: entry.service };
  }

  async perform(approval) {
    const { args, profileId, agent, plugin, service } = approval;
    let isAccepted = false;
    try {
      const { project, version, connection } = this.target(profileId, agent.id, plugin.id, service.id);
      if (project.scope !== args.scope) throw fail("The agent changed project since it asked.", 409);
      if (version !== args.version || connection.route !== args.route || connection.field !== args.field) throw fail("The plugin changed since the agent asked.", 409);
      if (args.forProject) this.projectFor(profileId, args.forProject, connection);
      await this.vault.useValue(args.scope, { entry: args.entry, name: args.secret, agent: agent.name, purpose: "plugin" }, async (value) => {
        isAccepted = await this.plugins.connectService(plugin.id, service.id, value, { profileId, admin: this.isAdmin(profileId), projectId: args.forProject }).catch(() => false);
      });
    } catch (error) {
      if (error.statusCode === 423) throw Object.assign(fail("The vault is locked. Unlock it to allow this.", 423, "vault-locked"), { keepPending: true });
      await this.audit(profileId, "plugin.connect", plugin.id, { ...this.auditDetails(approval), outcome: "failed" });
      throw fail(error.statusCode ? error.message : "The connection could not be made.", 409);
    }
    await this.audit(profileId, "plugin.connect", plugin.id, { ...this.auditDetails(approval), outcome: isAccepted ? "connected" : "failed" });
    // The plugin's own message could quote the value, so nobody gets it here.
    if (!isAccepted) throw fail(`${plugin.name} did not accept this value. Check it in the vault, or connect ${service.title} in the plugin.`, 409);
    return {};
  }

  // The service is now connected for that project: a card still asking for it has nothing left to ask.
  connected({ profileId, plugin, service, projectId }) {
    if (!projectId) return;
    this.prune();
    for (const item of this.approvals.values()) {
      if (item.status === "pending" && item.profileId === profileId && item.plugin.id === plugin && item.service.id === service && (item.forProject || item.project).id === projectId) this.settle(item, { status: "done", args: null });
    }
  }

  async decide(profileId, id, approve) {
    const view = await super.decide(profileId, id, approve);
    if (!approve) await this.audit(profileId, "plugin.connect", view.plugin.id, { ...this.auditDetails(view), outcome: "refused" });
    return view;
  }

  auditDetails({ agent, service, entry, secret, project, forProject }) {
    return { service: service.id, entry, secret, projectId: project.id, ...(forProject ? { forProjectId: forProject.id } : {}), agent: agent.name, agentId: agent.id };
  }

  view(approval) {
    return { ...super.view(approval), isVaultLocked: approval.status === "pending" && !this.vault.session(approval.args.scope) };
  }

  agentView({ id, status, plugin, service, forProject, expiresAt }) {
    return { id, status: AGENT_STATUS[status], plugin: plugin.id, service: service.id, ...(forProject ? { project: forProject.id } : {}), expiresAt };
  }

  // An agent follows its own requests only.
  async waitAsAgent(profileId, agentId, id, waitMs) {
    if (this.get(profileId, id).agent.id !== agentId) throw fail("Approval not found.", 404);
    return this.agentView(await this.wait(profileId, id, waitMs));
  }
}
