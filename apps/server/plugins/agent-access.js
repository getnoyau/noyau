// SPDX-License-Identifier: AGPL-3.0-only
// Agents manage the plugins of the signed Noyau catalogue for an administrator who allowed it (docs/adr/0010).
// Any other source, uninstalling and new permissions stay with a person.
import { PLUGIN_ID, compareVersions } from "../../../packages/shared/plugin-manifest.js";
import { SessionStore } from "../session-store.js";

export const PLUGINS_URL = "/?view=admin&section=modules";
const SETTING_NAME = "Let my agents manage catalogue plugins";

const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });
const agentDetails = (agent) => ({ agent: agent.name, agentId: agent.id });

export class AgentPlugins {
  constructor({ plugins, file, isAdmin, audit = async () => {}, notify = async () => {} }) {
    Object.assign(this, { plugins, isAdmin, audit, notify });
    this.store = new SessionStore(file);
    this.last = Promise.resolve();
  }

  async load() { await this.store.load(); return this; }

  // Each administrator decides for their own agents; off until they turn it on.
  isEnabled(profileId) { return this.store.get(profileId)?.enabled === true; }

  async setEnabled(profileId, enabled) {
    if (typeof enabled !== "boolean") throw fail("Choose on or off.", 400);
    if (!this.isAdmin(profileId)) throw fail("Only an administrator can manage plugins.", 403, "admin-only");
    await this.store.set(profileId, { enabled });
    await this.audit(profileId, "plugin.agent-access", "plugins", { enabled });
    return { enabled };
  }

  async forget(profileId) { await this.store.remove(profileId); }

  requireAllowed(profileId) {
    if (!this.isAdmin(profileId)) throw fail("Only the agents of an administrator can manage plugins.", 403, "admin-only");
    if (!this.isEnabled(profileId)) throw fail(`Your owner does not let agents manage plugins. They can turn on "${SETTING_NAME}" in Administration > Plugins.`, 403, "agent-plugins-off");
  }

  // One change at a time: two installs of the same plugin would write the same folder.
  run(work) {
    const next = this.last.then(work, work);
    this.last = next.catch(() => {});
    return next;
  }

  async list(profileId) {
    this.requireAllowed(profileId);
    const installed = this.plugins.list().plugins.filter((plugin) => plugin.installed).map((plugin) => ({
      id: plugin.id, name: plugin.name, version: plugin.version, enabled: plugin.enabled, compatible: plugin.compatible,
      source: plugin.source?.kind || "unknown", manageable: plugin.source?.kind === "registry",
      services: (this.plugins.entry(plugin.id).manifest.contributes.connections || []).map(({ id, title }) => ({ id, title })),
    }));
    try {
      const catalogue = (await this.plugins.registryCatalog()).plugins.map(({ id, name, description, version, installed: current, update, compatible, permissions }) => ({ id, name, description, version, installed: current, update, compatible, permissions: permissions.map((permission) => permission.label) }));
      return { installed, catalogue };
    } catch (error) {
      return { installed, catalogue: [], catalogueError: error.message };
    }
  }

  install(profileId, agent, id) {
    return this.run(async () => {
      this.requireAllowed(profileId);
      if (this.plugins.state(this.checkedId(id))?.installed) throw fail("This plugin is already installed. Use update to get its latest version.", 409, "already-installed");
      const preview = await this.stage(id);
      return this.confirm(preview, preview.permissions.map((permission) => permission.id), { profileId, agent, verb: "installed" });
    });
  }

  update(profileId, agent, id) {
    return this.run(async () => {
      this.requireAllowed(profileId);
      const { version } = this.requireCatalogue(id);
      const preview = await this.stage(id);
      if (compareVersions(preview.version, version) <= 0) {
        await this.plugins.discard(preview.token);
        return { status: "up-to-date", plugin: { id, version } };
      }
      const granted = this.plugins.granted(id);
      const added = preview.permissions.filter((permission) => !granted.includes(permission.id));
      if (added.length) {
        await this.plugins.discard(preview.token);
        await this.audit(profileId, "plugin.update.refused", id, { version: preview.version, newPermissions: added.map((permission) => permission.id), ...agentDetails(agent) });
        const labels = added.map((permission) => permission.label).join(", ");
        await this.tell(profileId, id, { level: "action", title: `${preview.name} needs your OK to update`, body: `${agent.name} wants to install version ${preview.version}, which asks for: ${labels}. Update it in Administration > Plugins.` });
        throw fail(`Version ${preview.version} asks for new permissions (${labels}). Only your owner can accept them, in Administration > Plugins. They have been told.`, 409, "new-permissions");
      }
      return this.confirm(preview, granted, { profileId, agent, verb: "updated", previous: version });
    });
  }

  setPluginEnabled(profileId, agent, id, enabled) {
    return this.run(async () => {
      this.requireAllowed(profileId);
      const state = this.requireCatalogue(id);
      if (state.enabled === enabled) return { status: enabled ? "already-enabled" : "already-disabled", plugin: { id, version: state.version } };
      const plugin = await this.plugins.update(id, { enabled });
      await this.audit(profileId, "plugin.update", id, { enabled, ...agentDetails(agent) });
      await this.tell(profileId, id, { title: `${plugin.name} ${enabled ? "turned on" : "turned off"} by ${agent.name}`, body: "Change it in Administration > Plugins." });
      return { status: enabled ? "enabled" : "disabled", plugin: { id, version: state.version } };
    });
  }

  checkedId(id) {
    if (!PLUGIN_ID.test(String(id || ""))) throw fail("Give the id of a plugin of the Noyau catalogue.", 400, "invalid-id");
    return id;
  }

  requireCatalogue(id) {
    const state = this.plugins.state(this.checkedId(id));
    if (!state?.installed) throw fail("This plugin is not installed.", 404, "not-installed");
    if (state.source?.kind !== "registry") throw fail("This plugin does not come from the Noyau catalogue: only your owner can manage it.", 403, "not-catalogue");
    return state;
  }

  // Always the latest signed release: the agent chooses neither the source nor the version.
  async stage(id) {
    const preview = await this.plugins.stage({ kind: "registry", id });
    if (preview.compatible) return preview;
    await this.plugins.discard(preview.token);
    throw fail(`${preview.name} ${preview.version} needs Noyau ${preview.noyau}.`, 409, "incompatible");
  }

  async confirm(preview, accepted, { profileId, agent, verb, previous = null }) {
    const { id, name, version } = preview;
    try { await this.plugins.confirm(preview.token, { accepted }); }
    finally { await this.plugins.discard(preview.token); }
    await this.audit(profileId, "plugin.install", id, { version, source: "registry", permissions: accepted, ...(previous ? { previous } : {}), ...agentDetails(agent) });
    const permissions = preview.permissions.map((permission) => permission.label).join(", ");
    await this.tell(profileId, id, { title: `${name} ${verb} by ${agent.name}`, body: `Version ${version} from the Noyau catalogue.${previous || !permissions ? "" : ` It can: ${permissions}.`}` });
    return { status: verb, plugin: { id, name, version, enabled: this.plugins.state(id).enabled } };
  }

  async tell(profileId, id, entry) {
    await this.notify(profileId, { kind: "plugin", level: "info", group: `plugin-agent-${id}`, url: PLUGINS_URL, ...entry }).catch(() => {});
  }
}
