// SPDX-License-Identifier: AGPL-3.0-only
// New versions of the plugins installed from the signed Noyau catalogue: what is waiting, and automatic installs when an
// administrator turned them on. A version that asks for a new permission always waits for a person.
import { compareVersions, parseVersion } from "../../../packages/shared/plugin-manifest.js";
import { logEvent, swallow } from "../observability.js";
import { SessionStore } from "../session-store.js";
import { PLUGINS_URL } from "./agent-access.js";

const CHECK_MS = 60 * 60_000;
const RETRY_MS = 10 * 60_000;
const FIRST_CHECK_MS = 60_000;

const fail = (message, statusCode, code) => Object.assign(new Error(message), { statusCode, code });

export class PluginUpdates {
  // run: the queue shared with the agents' installs, so that two changes never write the same folder.
  constructor({ plugins, file, isAdmin, adminIds, run, isCheckAllowed = () => true, audit = async () => {}, notify = async () => {}, now = () => Date.now() }) {
    Object.assign(this, { plugins, isAdmin, adminIds, run, isCheckAllowed, audit, notify, now });
    this.store = new SessionStore(file);
    this.releases = [];
    this.checkedAt = 0;
    this.triedAt = 0;
    this.checking = null;
    this.installing = null;
    this.error = null;
    // Any read of the catalogue counts, so the Plugins page and the Update section never disagree.
    plugins.onCatalogue = (releases) => Object.assign(this, { releases, checkedAt: this.now(), triedAt: this.now(), error: null });
  }

  async load() { await this.store.load(); return this; }

  start() {
    const pass = () => this.pass().catch((error) => logEvent("warn", "plugin_update_check_failed", { message: error.message }));
    this.timers = [setTimeout(pass, FIRST_CHECK_MS), setInterval(pass, CHECK_MS)];
    for (const timer of this.timers) timer.unref();
  }

  stop() { for (const timer of this.timers || []) clearTimeout(timer); }

  isAutomatic() { return this.store.get("settings")?.automatic === true; }

  // Read against the versions installed now, so an update done since the last check leaves the list at once.
  pending() {
    return this.releases.flatMap(({ id, name, version, compatible, permissions }) => {
      const state = this.plugins.state(id);
      const isNewer = state?.installed && parseVersion(state.version) && parseVersion(version) && compareVersions(version, state.version) > 0;
      if (!isNewer || !compatible || this.plugins.bundled.has(id)) return [];
      const granted = this.plugins.granted(id);
      return [{ id, name, version: state.version, latest: version, newPermissions: permissions.filter((permission) => !granted.includes(permission.id)).map((permission) => permission.label) }];
    });
  }

  requireAdmin(profileId) { if (!this.isAdmin(profileId)) throw fail("Only an administrator can manage plugins.", 403, "admin-only"); }

  async view(profileId) {
    this.requireAdmin(profileId);
    await this.refresh();
    return { automatic: this.isAutomatic(), checkedAt: this.checkedAt ? new Date(this.checkedAt).toISOString() : null, error: this.error, updates: this.pending() };
  }

  async setAutomatic(profileId, automatic) {
    this.requireAdmin(profileId);
    if (typeof automatic !== "boolean") throw fail("Choose on or off.", 400);
    await this.store.set("settings", { automatic });
    await this.audit(profileId, "plugin.auto-update", "plugins", { enabled: automatic });
    if (automatic) void this.pass().catch(swallow("plugin.auto-update"));
    return { automatic };
  }

  // One read of the catalogue an hour at most, sooner after a failure. Follows the "check for new versions" setting.
  async refresh() {
    const isFresh = this.now() - this.triedAt < (this.error ? RETRY_MS : CHECK_MS);
    if ((this.triedAt && isFresh) || !this.isCheckAllowed()) return this.checking;
    this.triedAt = this.now();
    this.checking = this.plugins.registryCatalog().catch((error) => { this.error = error.message; }).finally(() => { this.checking = null; });
    return this.checking;
  }

  pass() {
    this.installing ||= this.installAll().finally(() => { this.installing = null; });
    return this.installing;
  }

  async installAll() {
    await this.refresh();
    for (const update of this.pending()) {
      if (!this.isAutomatic()) return;
      // Installed from a folder or a repository: its owner chose that copy, only they replace it.
      if (this.plugins.state(update.id).source?.kind !== "registry") continue;
      if (update.newPermissions.length) { await this.askOnce(update, update.newPermissions); continue; }
      // A plugin at work (a post being published) is left alone until the next pass.
      if (this.plugins.runtime.isBusy(update.id)) continue;
      await this.run(() => this.install(update)).catch((error) => logEvent("warn", "plugin_auto_update_failed", { plugin: update.id, version: update.latest, message: error.message }));
    }
  }

  async install({ id, latest }) {
    const state = this.plugins.state(id);
    if (!state?.installed || state.source?.kind !== "registry" || compareVersions(latest, state.version) <= 0) return;
    const preview = await this.plugins.stage({ kind: "registry", id, version: latest });
    try {
      // The package decides, not the catalogue's summary of it.
      const granted = this.plugins.granted(id);
      const added = preview.permissions.filter((permission) => !granted.includes(permission.id));
      if (added.length) return await this.askOnce({ id, name: preview.name, latest }, added.map((permission) => permission.label));
      await this.plugins.confirm(preview.token, { accepted: granted });
      await this.audit(null, "plugin.install", id, { version: latest, previous: state.version, source: "registry", automatic: true });
      await this.tell(id, { level: "info", title: `${preview.name} updated to ${latest}`, body: "Installed automatically from the Noyau catalogue." });
    } finally {
      await this.plugins.discard(preview.token);
    }
  }

  async askOnce({ id, name, latest }, labels) {
    if (this.store.get(`asked:${id}`) === latest) return;
    await this.store.set(`asked:${id}`, latest);
    await this.tell(id, { level: "action", title: `${name} needs your OK to update`, body: `Version ${latest} asks for: ${labels.join(", ")}. Update it in Administration > Plugins.` });
  }

  async tell(id, entry) {
    for (const profileId of this.adminIds()) {
      await this.notify(profileId, { kind: "plugin", group: `plugin-update-${id}`, url: PLUGINS_URL, ...entry }).catch(swallow("plugin.auto-update.notify"));
    }
  }
}
