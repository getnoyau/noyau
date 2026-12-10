// SPDX-License-Identifier: AGPL-3.0-only
// New Noyau versions: GitHub releases of the official repository, queried at startup then every 6 h.
// The request carries no instance data (no version, no identifier): generic User-Agent, nothing else.
import fs from "node:fs/promises";
import { HOURLY, swallow } from "./observability.js";
import { writeJsonAtomic } from "./json-file.js";

const DEFAULT_UPDATE_REPO = "getnoyau/noyau";
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 30 * 1000;
const HOURLY_TICK_MS = 60 * 60 * 1000;
const NOTES_MAX = 20_000;
const CHANNELS = new Set(["stable", "beta", "development"]);
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** "v1.2.3-beta.1" → { major, minor, patch, pre: ["beta", 1] }; null if it is not a version. */
export function parseSemver(value) {
  const match = String(value || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  const pre = match[4] ? match[4].split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [];
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre };
}

/** Semver order: a prerelease comes before the final version of the same number. */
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

/** Most recent release of the channel: never a draft; prereleases only on the beta channel. */
export function pickRelease(releases, { channel = "stable" } = {}) {
  let best = null;
  for (const release of Array.isArray(releases) ? releases : []) {
    const allowPre = channel === "beta" || channel === "development";
    if (!release || release.draft || (release.prerelease && !allowPre)) continue;
    const version = parseSemver(release.tag_name);
    if (!version || (version.pre.length && !allowPre)) continue;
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

/** GitHub's anonymous quota (60 an hour per address) is shared with everything else on the machine: running out is not a failure. */
export class RateLimited extends Error {
  constructor(resetAt) { super("GitHub rate limit reached."); this.resetAt = resetAt; }
}

function rateLimitReset(response, now) {
  const limited = response.status === 429 || (response.status === 403 && (response.headers?.get?.("x-ratelimit-remaining") === "0" || response.headers?.get?.("retry-after")));
  if (!limited) return null;
  const reset = Number(response.headers?.get?.("x-ratelimit-reset")) * 1000;
  const retryAfter = Number(response.headers?.get?.("retry-after")) * 1000;
  return Number.isFinite(reset) && reset > now ? reset : now + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60 * 60 * 1000);
}

/** Reads the GitHub API: the chosen release and the commit of its tag (null if the API does not give it). */
export async function fetchLatestRelease({ repo, channel = "stable", fetchImpl = fetch, timeoutMs = 15_000, now = Date.now() }) {
  const get = async (url) => {
    const response = await fetchImpl(`https://api.github.com/repos/${repo}${url}`, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404) return null;
    const resetAt = rateLimitReset(response, now);
    if (resetAt) throw new RateLimited(resetAt);
    if (!response.ok) throw new Error(`GitHub returned ${response.status}.`);
    return response.json();
  };
  // /releases/latest already excludes drafts and prereleases; the beta channel reads the list.
  const releases = channel === "beta" || channel === "development" ? await get("/releases?per_page=30") : [await get("/releases/latest")].filter(Boolean);
  const latest = pickRelease(releases, { channel });
  if (!latest) return null;
  latest.commit = await tagCommit({ get, tag: latest.tag }).catch(() => null);
  return latest;
}

async function tagCommit({ get, tag }) {
  const ref = await get(`/git/ref/tags/${encodeURIComponent(tag)}`);
  let object = ref?.object;
  // Annotated tag: the "tag" object points to the commit.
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
    await writeJsonAtomic(this.file, this.data, { newline: false, dirMode: 0o700 });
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
    // The cache only applies to the channel and repository it was read from.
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
      retryAt: settings.enabled ? cache?.retryAt || null : null,
      available: Boolean(latest && compareSemver(latest.version, this.currentVersion) > 0),
    };
  }

  /** Checks now, or returns the cache if it is under 6 h old. A network error keeps the last known release. */
  async check({ force = false } = {}) {
    await this.load();
    const settings = this.settings();
    if (!settings.enabled) return this.state();
    const cache = this.state();
    if (!force && cache.checkedAt && this.now() - Date.parse(cache.checkedAt) < CHECK_INTERVAL_MS) return cache;
    // Out of quota: asking again before the reset would only fail again.
    if (cache.retryAt && this.now() < Date.parse(cache.retryAt)) return cache;
    this.pending ||= (async () => {
      const at = new Date(this.now()).toISOString();
      try {
        const latest = await fetchLatestRelease({ repo: settings.repo, channel: settings.channel, fetchImpl: this.fetchImpl, now: this.now() });
        this.data.cache = { repo: settings.repo, channel: settings.channel, checkedAt: at, latest, error: null };
      } catch (error) {
        if (error instanceof RateLimited) {
          // Keep the last result and its error state untouched; retry once GitHub resets the quota.
          this.data.cache = { repo: settings.repo, channel: settings.channel, checkedAt: cache.checkedAt, latest: cache.latest, error: cache.error, retryAt: new Date(error.resetAt).toISOString() };
          if (this.data.cache.error && /rate limit/i.test(this.data.cache.error)) this.data.cache.error = null;
          await this.save().catch(swallow("update-check.save"));
          return;
        }
        this.log(`[update] check failed : ${error.message}`);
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
    // Hourly ticks: a check skipped for lack of quota is retried within the hour; the 6 h cache still bounds requests.
    const every = setInterval(tick, Math.min(CHECK_INTERVAL_MS, HOURLY_TICK_MS));
    first.unref?.(); every.unref?.();
    this.timers = [first, every];
    return this;
  }

  stop() { for (const timer of this.timers) { clearTimeout(timer); clearInterval(timer); } this.timers = []; }
}
