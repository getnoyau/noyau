// SPDX-License-Identifier: AGPL-3.0-only
// Nouvelles versions de Noyau : releases GitHub du dépôt officiel, interrogées au démarrage puis toutes les 6 h.
// La requête ne porte aucune donnée de l'instance (ni version, ni identifiant) : User-Agent générique, rien d'autre.
import fs from "node:fs/promises";
import path from "node:path";
import { HOURLY, swallow } from "./observability.js";

export const DEFAULT_UPDATE_REPO = "getnoyau/noyau";
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 30 * 1000;
const NOTES_MAX = 20_000;
const CHANNELS = new Set(["stable", "beta"]);
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** « v1.2.3-beta.1 » → { major, minor, patch, pre: ["beta", 1] } ; null si ce n'est pas une version. */
export function parseSemver(value) {
  const match = String(value || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const pre = match[4] ? match[4].split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [];
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre };
}

/** Ordre semver : une préversion passe avant la version finale du même numéro. */
export function compareSemver(left, right) {
  const a = typeof left === "string" ? parseSemver(left) : left;
  const b = typeof right === "string" ? parseSemver(right) : right;
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  for (const key of ["major", "minor", "patch"]) if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  if (!a.pre.length || !b.pre.length) return a.pre.length === b.pre.length ? 0 : a.pre.length ? -1 : 1;
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    const [x, y] = [a.pre[index], b.pre[index]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    if (typeof x === typeof y) return x > y ? 1 : -1;
    return typeof x === "number" ? -1 : 1;
  }
  return 0;
}

/** Release la plus récente du canal : jamais de brouillon ; préversions seulement sur le canal bêta. */
export function pickRelease(releases, { channel = "stable" } = {}) {
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.draft || (release.prerelease && channel !== "beta")) continue;
    const version = parseSemver(release.tag_name);
    if (!version || (version.pre.length && channel !== "beta")) continue;
    if (!best || compareSemver(version, best.version) > 0) best = { release, version };
  }
  if (!best) return null;
  const { release } = best;
  return {
    version: String(release.tag_name).replace(/^v/, ""),
    tag: String(release.tag_name),
    name: String(release.name || release.tag_name).slice(0, 200),
    notes: String(release.body || "").slice(0, NOTES_MAX),
    url: typeof release.html_url === "string" && release.html_url.startsWith("https://github.com/") ? release.html_url : null,
    publishedAt: release.published_at || null,
    prerelease: Boolean(release.prerelease),
  };
}

export function updateRepo(env = process.env) {
  const repo = String(env.NOYAU_UPDATE_REPO || DEFAULT_UPDATE_REPO).trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  return REPO_PATTERN.test(repo) ? repo : DEFAULT_UPDATE_REPO;
}

const HEADERS = { accept: "application/vnd.github+json", "user-agent": "noyau-update-check", "x-github-api-version": "2022-11-28" };

/** Lit l'API GitHub : la release choisie et le commit de son étiquette (null si l'API ne le donne pas). */
export async function fetchLatestRelease({ repo, channel = "stable", fetchImpl = fetch, timeoutMs = 15_000 }) {
  const get = async (url) => {
    const response = await fetchImpl(`https://api.github.com/repos/${repo}${url}`, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub a répondu ${response.status}${response.status === 403 ? " (limite de requêtes atteinte, nouvel essai plus tard)" : ""}.`);
    return response.json();
  };
  // /releases/latest exclut déjà brouillons et préversions ; le canal bêta lit la liste.
  const releases = channel === "beta" ? await get("/releases?per_page=30") : [await get("/releases/latest")].filter(Boolean);
  const latest = pickRelease(releases, { channel });
  if (!latest) return null;
  latest.commit = await tagCommit({ get, tag: latest.tag }).catch(() => null);
  return latest;
}

async function tagCommit({ get, tag }) {
  const ref = await get(`/git/ref/tags/${encodeURIComponent(tag)}`);
  let object = ref?.object;
  // Étiquette annotée : l'objet « tag » pointe vers le commit.
  for (let depth = 0; object?.type === "tag" && depth < 3; depth += 1) object = (await get(`/git/tags/${object.sha}`))?.object;
  return object?.type === "commit" && /^[0-9a-f]{40}$/.test(object.sha) ? object.sha : null;
}

export class UpdateChecker {
  constructor({ file, currentVersion, env = process.env, fetchImpl = fetch, now = () => Date.now(), log = () => {} }) {
    Object.assign(this, { file, currentVersion, env, fetchImpl, now, log });
    this.data = { settings: {}, cache: null };
    this.loaded = null;
    this.pending = null;
    this.timers = [];
  }

  async load() {
    this.loaded ||= fs.readFile(this.file, "utf8").then((raw) => { const parsed = JSON.parse(raw); this.data = { settings: parsed.settings || {}, cache: parsed.cache || null }; }, () => {});
    return this.loaded;
  }

  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    await fs.rename(temp, this.file);
  }

  settings() {
    const dnt = /^(1|true)$/i.test(String(this.env.DO_NOT_TRACK || "").trim());
    const offline = /^(1|true)$/i.test(String(this.env.NOYAU_OFFLINE || "").trim());
    const lockedByEnv = this.env.NOYAU_UPDATE_CHECK === "0" || this.env.NOYAU_UPDATE_CHECK === "false" || dnt || offline;
    const channel = CHANNELS.has(this.data.settings.channel) ? this.data.settings.channel : "stable";
    return { enabled: !lockedByEnv && this.data.settings.enabled !== false, channel, lockedByEnv, repo: updateRepo(this.env) };
  }

  async setSettings({ enabled, channel } = {}) {
    await this.load();
    const previous = this.settings();
    if (typeof enabled === "boolean") this.data.settings.enabled = enabled;
    if (CHANNELS.has(channel)) this.data.settings.channel = channel;
    // Le cache ne vaut que pour le canal et le dépôt où il a été lu.
    if (previous.channel !== this.settings().channel) this.data.cache = null;
    await this.save();
    return this.settings();
  }

  state() {
    const settings = this.settings();
    const cache = this.data.cache && this.data.cache.channel === settings.channel && this.data.cache.repo === settings.repo ? this.data.cache : null;
    const latest = settings.enabled ? cache?.latest || null : null;
    return {
      current: this.currentVersion,
      settings,
      checkedAt: settings.enabled ? cache?.checkedAt || null : null,
      error: settings.enabled ? cache?.error || null : null,
      latest,
      available: Boolean(latest && compareSemver(latest.version, this.currentVersion) > 0),
    };
  }

  /** Vérifie maintenant, ou rend le cache s'il a moins de 6 h. Une erreur réseau garde la dernière release connue. */
  async check({ force = false } = {}) {
    await this.load();
    const settings = this.settings();
    if (!settings.enabled) return this.state();
    const cache = this.state();
    if (!force && cache.checkedAt && this.now() - Date.parse(cache.checkedAt) < CHECK_INTERVAL_MS) return cache;
    this.pending ||= (async () => {
      const at = new Date(this.now()).toISOString();
      try {
        const latest = await fetchLatestRelease({ repo: settings.repo, channel: settings.channel, fetchImpl: this.fetchImpl });
        this.data.cache = { repo: settings.repo, channel: settings.channel, checkedAt: at, latest, error: null };
      } catch (error) {
        this.log(`[update] vérification impossible : ${error.message}`);
        this.data.cache = { repo: settings.repo, channel: settings.channel, checkedAt: at, latest: cache.latest, error: String(error.message || error).slice(0, 300) };
      }
      await this.save().catch(swallow("update-check.save"));
    })().finally(() => { this.pending = null; });
    await this.pending;
    return this.state();
  }

  start() {
    const tick = () => { void this.check().catch(swallow("update-check.tick", { repeatMs: HOURLY })); };
    const first = setTimeout(tick, FIRST_CHECK_MS);
    const every = setInterval(tick, CHECK_INTERVAL_MS);
    first.unref?.(); every.unref?.();
    this.timers = [first, every];
    return this;
  }

  stop() { for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer); } this.timers = []; }
}
