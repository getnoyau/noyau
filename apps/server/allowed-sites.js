// SPDX-License-Identifier: AGPL-3.0-only
// Sites the user allowed agents to use in their Chrome, remembered per profile: one Allow covers every later
// lending of that site, until the user removes it in Settings > Chrome for agents. By default agents need no Allow at
// all; "Ask before an agent opens a new site" (off by default) brings the per-site Allow back.
import fs from "node:fs/promises";
import path from "node:path";

const MAX_SITES = 200;
// Not a profile id: profile ids never start with "#".
const SETTINGS_KEY = "#askFirst";

export function siteOrigin(value) {
  try {
    const url = new URL(String(value || ""));
    return ["http:", "https:"].includes(url.protocol) ? url.origin : "";
  } catch {
    return "";
  }
}

export class AllowedSites {
  constructor({ file, now = () => Date.now() }) {
    Object.assign(this, { file, now });
    this.data = null;
    this.writing = Promise.resolve();
  }

  async load() {
    if (!this.data) this.data = JSON.parse(await fs.readFile(this.file, "utf8").catch(() => "{}")) || {};
    return this.data;
  }

  async save() {
    const body = JSON.stringify(this.data, null, 2);
    this.writing = this.writing.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temp, body, { mode: 0o600 });
      await fs.rename(temp, this.file);
    });
    await this.writing;
  }

  async list(profileId) {
    const data = await this.load();
    return [...(data[profileId] || [])].sort((a, b) => a.site.localeCompare(b.site));
  }

  async add(profileId, value) {
    const site = siteOrigin(value);
    if (!site) throw Object.assign(new Error("Only a web site (http or https) can be allowed."), { statusCode: 400 });
    const data = await this.load();
    const sites = data[profileId] || [];
    if (sites.some((entry) => entry.site === site)) return { site, added: false };
    data[profileId] = [...sites, { site, allowedAtMs: this.now() }].slice(-MAX_SITES);
    await this.save();
    return { site, added: true };
  }

  async remove(profileId, value) {
    const site = siteOrigin(value);
    const data = await this.load();
    const sites = data[profileId] || [];
    if (!sites.some((entry) => entry.site === site)) return { site, removed: false };
    data[profileId] = sites.filter((entry) => entry.site !== site);
    await this.save();
    return { site, removed: true };
  }

  // True when the profile wants to Allow each new site; off by default, so agents open sites on their own.
  async askFirst(profileId) {
    const data = await this.load();
    return Boolean(data[SETTINGS_KEY]?.[profileId]);
  }

  async setAskFirst(profileId, on) {
    const data = await this.load();
    const settings = { ...(data[SETTINGS_KEY] || {}) };
    if (on) settings[profileId] = true;
    else delete settings[profileId];
    data[SETTINGS_KEY] = settings;
    await this.save();
    return { askFirst: Boolean(on) };
  }
}
