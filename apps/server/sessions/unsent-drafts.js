// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Which agents hold an unsent text or queued messages, told by each open device. Only their ids: the text stays there.
import { readJsonFile, writeJsonAtomic } from "../json-file.js";

const MAX_DEVICES = 50;
const MAX_AGENTS = 500;
// A device not seen for this long no longer keeps an agent in the list.
const DEVICE_TTL_MS = 60 * 24 * 60 * 60_000;
const VALID_DEVICE = /^[\w-]{8,64}$/;
const VALID_AGENT = /^[\w-]{1,80}$/;

export class UnsentDrafts {
  /** @param {{ file: string, now?: () => number }} options */
  constructor({ file, now = () => Date.now() }) {
    this.file = file;
    this.now = now;
    /** @type {Record<string, Record<string, { agents: string[], atMs: number }>>} */ this.value = {};
    this.queue = Promise.resolve();
    this.isUnreadable = false;
  }

  async load() {
    try { this.value = (await readJsonFile(this.file, {})) || {}; }
    catch (error) { this.isUnreadable = true; throw error; }
    return this;
  }

  /** The full list of one device replaces its previous one. @param {string} profileId @param {unknown} device @param {unknown} agents */
  async report(profileId, device, agents) {
    if (typeof device !== "string" || !VALID_DEVICE.test(device) || !Array.isArray(agents)) throw Object.assign(new Error("Invalid draft list."), { statusCode: 400 });
    const now = this.now();
    const devices = Object.entries({ ...this.value[profileId], [device]: { agents: agents.map(String).filter((id) => VALID_AGENT.test(id)).slice(0, MAX_AGENTS), atMs: now } })
      .filter(([, item]) => item.agents.length && now - item.atMs < DEVICE_TTL_MS)
      .sort(([, a], [, b]) => b.atMs - a.atMs).slice(0, MAX_DEVICES);
    this.value = { ...this.value, [profileId]: Object.fromEntries(devices) };
    const written = this.queue.then(() => writeJsonAtomic(this.file, this.value));
    this.queue = written.catch(() => {});
    await written;
  }

  /** @param {string[]} names every id of the agent */
  has(names) {
    // Which agents hold a text is not known until the next start: an empty answer would let one be archived.
    if (this.isUnreadable) throw new Error("The list of unsent drafts could not be read.");
    const now = this.now();
    return Object.values(this.value).some((devices) => Object.values(devices).some((item) => now - item.atMs < DEVICE_TTL_MS && item.agents.some((id) => names.includes(id))));
  }
}
