// SPDX-License-Identifier: AGPL-3.0-only
import { readBoundedLines } from "./bounded-lines.js";
// Bounded disk use over months: per-category retention, dry-run plan first, then a safe apply.
// Compression is reversible (.jsonl -> .jsonl.gz, read back by the app); deletions only touch reproducible data.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const GZIP_RESERVE_BYTES = 64 * 1024 * 1024;
const DAY = 86_400_000;
const SAMPLE = 20;
const MAX_WALK = 400_000;
// JSONL transcripts shrink to roughly a tenth; the plan estimates, the run reports the real figure.
const COMPRESS_SAVING = 0.88;

// scope "profile": each profile sets it for its own data; "machine": admins only.
export const CATEGORIES = [
  { key: "archivedTranscripts", scope: "profile", action: "compress", enabled: true, days: 30, min: 7, max: 365 },
  { key: "uploads", scope: "profile", action: "delete", enabled: false, days: 180, min: 30, max: 3650, irreplaceable: true },
  { key: "orphanTranscripts", scope: "machine", action: "compress", enabled: false, days: 14, min: 3, max: 365 },
  { key: "oldCompressedTranscripts", scope: "machine", action: "delete", enabled: false, days: 365, min: 90, max: 3650, irreplaceable: true },
  { key: "engineLogs", scope: "machine", action: "delete", enabled: true, days: 14, min: 3, max: 365 },
  { key: "engineScratch", scope: "machine", action: "delete", enabled: true, days: 7, min: 2, max: 90 },
  { key: "testLeftovers", scope: "machine", action: "delete", enabled: true, days: 14, min: 1, max: 365 },
  { key: "caches", scope: "machine", action: "delete", enabled: true, days: 30, min: 7, max: 365 },
  { key: "mobileBuilds", scope: "machine", action: "delete", enabled: true, keep: 1, min: 1, max: 20 },
  { key: "voiceTemp", scope: "machine", action: "delete", enabled: true, days: 7, min: 2, max: 90 },
  { key: "sandboxHomes", scope: "machine", action: "info" },
  { key: "projectFiles", scope: "machine", action: "info" },
  { key: "modelFiles", scope: "machine", action: "info" },
  { key: "liveTranscripts", scope: "machine", action: "info" },
  { key: "voiceAssets", scope: "machine", action: "info" },
  { key: "sharedTrash", scope: "machine", action: "info", days: 30 },
  { key: "agentMemory", scope: "machine", action: "info" },
];
const isVoiceDownload = (name) => /^(model\.zip|piper\.tar\.gz|parakeet\.tar\.bz2)(\.part)?$/.test(name);
const BY_KEY = new Map(CATEGORIES.map((category) => [category.key, category]));
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROFILE_DIR = (id) => String(id || "default").replace(/[^\w-]/g, "_");

function absent(error) { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; }
async function lstat(file) { return fs.lstat(file).catch(absent); }
async function readdir(dir) {
  if (!(await lstat(dir))?.isDirectory()) return [];
  return fs.readdir(dir, { withFileTypes: true });
}

// Files under dir (no symlinks followed), with an optional depth limit.
async function walkFiles(dir, { depth = Infinity, match = () => true, budget = { left: MAX_WALK }, onFile = null, onDirectory = null } = {}) {
  const found = [];
  const walk = async (current, level) => {
    const stat = await lstat(current);
    if (!stat?.isDirectory()) return;
    onDirectory?.(stat);
    const handle = await fs.opendir(current);
    for await (const entry of handle) {
      if (budget.left-- <= 0) return;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (level < depth) await walk(full, level + 1); continue; }
      if (!entry.isFile() || !match(entry.name, full)) continue;
      const stat = await lstat(full);
      if (stat?.isFile()) {
        const item = { path: full, size: stat.size, mtimeMs: stat.mtimeMs };
        if (onFile) onFile(item);
        else found.push(item);
      }
    }
  };
  await walk(dir, 0);
  return found;
}

// A folder counts as one unit: its age is its newest file, so a session still writing is never stale.
async function folderUnit(dir) {
  const budget = { left: MAX_WALK };
  const stat = await lstat(dir);
  if (!stat?.isDirectory()) return null;
  const unit = { path: dir, dir: true, size: 0, mtimeMs: stat.mtimeMs, files: 0 };
  await walkFiles(dir, { budget, onDirectory(stat) { unit.mtimeMs = Math.max(unit.mtimeMs, stat.mtimeMs); }, onFile(file) {
    unit.size += file.size;
    unit.files++;
    unit.mtimeMs = Math.max(unit.mtimeMs, file.mtimeMs);
  } });
  return budget.left > 0 ? unit : null;
}

async function gzipFile(file, canCompress) {
  const before = await lstat(file);
  if (!before?.isFile()) throw new Error("missing");
  const disk = await fs.statfs(path.dirname(file));
  // Leave headroom for writers even for a nearly incompressible source.
  if (disk.bavail * disk.bsize < before.size * 1.01 + GZIP_RESERVE_BYTES) throw new Error("Insufficient compression headroom.");
  const target = `${file}.gz`;
  if (await lstat(target)) throw new Error("already compressed");
  const temporary = `${target}.tmp-${randomUUID()}`;
  try {
    await pipeline(createReadStream(file), createGzip({ level: 6 }), createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
    // A writer appended meanwhile: keep the original, it is no longer idle.
    const after = await lstat(file);
    if (!after || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error("changed during compression");
    await fs.utimes(temporary, before.atime, before.mtime);
    if (!canCompress()) throw new Error("session became active");
    await fs.link(temporary, target);
    await fs.unlink(temporary);
    if (!canCompress()) { await fs.rm(target); throw new Error("session became active"); }
    await fs.rm(file);
    return { freed: before.size - (await lstat(target)).size };
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

export async function gunzipFile(gzFile) {
  const target = gzFile.replace(/\.gz$/, "");
  if (target === gzFile || await lstat(target)) return false;
  const stat = await lstat(gzFile);
  if (!stat?.isFile()) return false;
  const temporary = `${target}.tmp-${randomUUID()}`;
  try {
    await pipeline(createReadStream(gzFile), createGunzip(), createWriteStream(temporary, { flags: "wx", mode: 0o600 }));
    await fs.utimes(temporary, stat.atime, stat.mtime);
    await fs.link(temporary, target);
    await fs.unlink(temporary);
    await fs.rm(gzFile);
    return true;
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

const transcriptKey = (file) => path.basename(file).replace(/\.jsonl(\.gz)?$/, "").replace(/^rollout-.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, "$1");
// Claude keeps subagent transcripts in <session>/subagents/: they belong to that session.
const ownerKey = (file) => {
  const parts = file.split(path.sep);
  const index = parts.lastIndexOf("subagents");
  return index > 0 && SESSION_ID.test(parts[index - 1]) ? parts[index - 1] : transcriptKey(file);
};

function referenceKeys(entries) {
  const keys = new Set();
  const paths = new Set();
  for (const entry of entries) {
    for (const value of [entry?.agentSessionId, entry?.threadId, entry?.conversationId]) if (value && SESSION_ID.test(String(value))) keys.add(String(value));
    if (entry?.transcriptPath) { paths.add(path.resolve(String(entry.transcriptPath))); keys.add(transcriptKey(String(entry.transcriptPath))); }
  }
  return { keys, paths };
}

export function defaultSettings() {
  const pick = (scope) => Object.fromEntries(CATEGORIES.filter((category) => category.scope === scope && category.action !== "info").map((category) => [category.key, { enabled: category.enabled, ...(category.keep ? { keep: category.keep } : { days: category.days }) }]));
  return { auto: true, intervalHours: 24, machine: pick("machine"), profileDefaults: pick("profile"), profiles: {} };
}

export class StorageMaintenance {
  constructor({
    dataDir, settingsFile = path.join(dataDir, "storage-maintenance.json"), home = os.homedir(), tmpDir = os.tmpdir(), uid = process.getuid?.() ?? 0,
    claudeRoots = async () => [], codexRoot = null, antigravityRoot = null,
    activeEntries = () => [], archives = async () => [], profiles = () => [], primaryProfileId = null,
    sweepSharedTrash = null, now = () => Date.now(), log = () => {},
  }) {
    Object.assign(this, { dataDir: path.resolve(dataDir), settingsFile, home, tmpDir, uid, claudeRoots, activeEntries, archives, profiles, primaryProfileId, sweepSharedTrash, now, log });
    this.codexRoot = codexRoot || path.join(home, ".codex", "sessions");
    this.antigravityRoot = antigravityRoot || path.join(home, ".gemini", "antigravity-cli");
    this.state = null;
    this.running = null;
    this.restoreGeneration = 0;
    this.compressing = null;
    this.timer = null;
    this.planCache = null;
  }

  async load() {
    if (this.state) return this.state;
    const saved = (await readJsonFile(this.settingsFile, {}).catch(() => ({}))) || {};
    const base = defaultSettings();
    const merge = (defaults, stored = {}) => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, { ...value, ...(stored?.[key] || {}) }]));
    this.state = {
      ...base, ...saved,
      machine: merge(base.machine, saved.machine),
      profileDefaults: base.profileDefaults,
      profiles: Object.fromEntries(Object.entries(saved.profiles || {}).map(([id, value]) => [id, merge(base.profileDefaults, value)])),
      runs: Array.isArray(saved.runs) ? saved.runs.slice(-10) : [],
    };
    // Previous releases persisted all defaults, so an old true value is not proof of consent.
    if (!saved.nativeCompressionOptIn) this.state.machine.orphanTranscripts.enabled = false;
    return this.state;
  }

  async save() {
    const { profileDefaults, ...state } = this.state;
    await writeJsonAtomic(this.settingsFile, state, { newline: false, dirMode: 0o700 });
  }

  profileSettings(profileId) {
    return this.state.profiles[profileId] || Object.fromEntries(Object.entries(this.state.profileDefaults).map(([key, value]) => [key, { ...value }]));
  }

  settingFor(key, profileId) {
    const category = BY_KEY.get(key);
    return category.scope === "machine" ? this.state.machine[key] : this.profileSettings(profileId)[key];
  }

  // Validated change from the UI; the caller has already checked admin rights for machine categories.
  async update({ key, enabled, days, keep, auto, profileId }) {
    await this.load();
    if (auto !== undefined) this.state.auto = Boolean(auto);
    if (key) {
      const category = BY_KEY.get(key);
      if (!category || category.action === "info") throw Object.assign(new Error("Unknown category."), { code: "INVALID_STORAGE_SETTINGS" });
      const target = category.scope === "machine" ? this.state.machine : (this.state.profiles[profileId] ||= this.profileSettings(profileId));
      const current = { ...target[key] };
      if (enabled !== undefined) {
        current.enabled = Boolean(enabled);
        if (key === "orphanTranscripts") this.state.nativeCompressionOptIn = current.enabled;
      }
      const clamp = (value) => Math.min(category.max, Math.max(category.min, Math.round(Number(value))));
      if (days !== undefined && category.days !== undefined) { if (!Number.isFinite(Number(days))) throw Object.assign(new Error("Invalid duration."), { code: "INVALID_STORAGE_SETTINGS" }); current.days = clamp(days); }
      if (keep !== undefined && category.keep !== undefined) { if (!Number.isFinite(Number(keep))) throw Object.assign(new Error("Invalid count."), { code: "INVALID_STORAGE_SETTINGS" }); current.keep = clamp(keep); }
      target[key] = current;
    }
    this.planCache = null;
    await this.save();
    return this.state;
  }

  async protection() {
    const active = referenceKeys(Object.values(this.activeEntries() || {}));
    const archived = await this.archives();
    const byKey = new Map();
    for (const entry of archived) {
      const refs = referenceKeys([entry]);
      for (const key of refs.keys) if (!active.keys.has(key)) byKey.set(key, entry.profileId || this.primaryProfileId);
    }
    return { active, archivedProfile: byKey };
  }

  async transcriptFiles(suffix = ".jsonl") {
    const roots = [path.join(this.home, ".claude"), ...(await this.claudeRoots())];
    const files = [];
    const append = (file) => files.push(file);
    for (const root of new Set(roots.map((item) => path.resolve(item)))) {
      await walkFiles(path.join(root, "projects"), { depth: 3, match: (name) => name.endsWith(suffix), onFile: append });
    }
    await walkFiles(this.codexRoot, { depth: 3, match: (name) => name.startsWith("rollout-") && name.endsWith(suffix), onFile: append });
    return files;
  }

  uploadDir(profileId) {
    const uploads = path.join(this.dataDir, "uploads");
    return profileId === this.primaryProfileId ? uploads : path.join(uploads, "profiles", PROFILE_DIR(profileId));
  }

  // One category's items: everything counted in usage, and those due for action under the current setting.
  async collect(key, { profileId = null, context }) {
    const category = BY_KEY.get(key);
    const setting = category.action === "info" ? {} : this.settingFor(key, profileId);
    const limit = this.now() - (setting?.days ?? category.days ?? 0) * DAY;
    const old = (item) => item.mtimeMs < limit;
    let items = [];
    let due = [];
    let compressed = [];
    if (key === "archivedTranscripts" || key === "orphanTranscripts") {
      const { active, archivedProfile } = context.protection;
      const mine = (file) => {
        if (active.paths.has(path.resolve(file.path)) || active.keys.has(ownerKey(file.path))) return null;
        const owner = archivedProfile.get(ownerKey(file.path));
        return key === "archivedTranscripts" ? (owner && owner === profileId ? file : null) : (owner ? null : file);
      };
      items = context.transcripts.map(mine).filter(Boolean);
      due = items.filter(old);
      compressed = context.compressed.filter((file) => {
        const owner = archivedProfile.get(ownerKey(file.path));
        return key === "archivedTranscripts" ? owner === profileId : !owner;
      });
    } else if (key === "oldCompressedTranscripts") {
      // Compressed transcripts tied to no agent, active or archived: deleting them is opt-in, they cannot be rebuilt.
      const { active, archivedProfile } = context.protection;
      items = context.compressed.filter((file) => !active.keys.has(ownerKey(file.path)) && !archivedProfile.has(ownerKey(file.path)));
      due = items.filter(old);
    } else if (["sandboxHomes", "projectFiles", "modelFiles"].includes(key)) {
      const dir = { sandboxHomes: "sandbox-homes", projectFiles: "project-files", modelFiles: "llm" }[key];
      const unit = await folderUnit(path.join(this.dataDir, dir));
      if (unit) items.push(unit);
    } else if (key === "voiceAssets") {
      const dir = path.join(this.dataDir, "voice");
      await walkFiles(dir, { onFile(file) {
        if (!isVoiceDownload(path.relative(dir, file.path))) {
          if (!items.length) items.push({ size: 0, files: 0 });
          items[0].size += file.size;
          items[0].files++;
        }
      } });
    } else if (key === "voiceTemp") {
      // The microphone is streamed. Only interrupted installer downloads are disposable.
      items = await walkFiles(path.join(this.dataDir, "voice"), { depth: 0, match: isVoiceDownload });
      due = items.filter(old);
    } else if (key === "liveTranscripts") {
      const { active } = context.protection;
      items = context.transcripts.filter((file) => active.paths.has(file.path) || active.keys.has(ownerKey(file.path)));
    } else if (key === "uploads") {
      const dir = this.uploadDir(profileId);
      // Depth 0: the primary profile's folder also holds the other profiles' folders.
      items = await walkFiles(dir, { depth: 0 });
      due = items.filter(old);
    } else if (key === "agentMemory") {
      items = await walkFiles(path.join(this.dataDir, "agent-memory"));
    } else if (key === "engineLogs") {
      const logs = await walkFiles(path.join(this.antigravityRoot, "log"), { depth: 0, match: (name) => name.endsWith(".log") });
      // The newest log is the live one (cli.log points at it).
      const newest = logs.reduce((best, file) => (!best || file.mtimeMs > best.mtimeMs ? file : best), null);
      items = logs;
      due = logs.filter((file) => file !== newest && old(file));
    } else if (key === "engineScratch") {
      const root = path.join(this.tmpDir, `claude-${this.uid}`);
      for (const project of await readdir(root)) {
        if (!project.isDirectory()) continue;
        for (const session of await readdir(path.join(root, project.name))) {
          if (!session.isDirectory()) continue;
          const unit = await folderUnit(path.join(root, project.name, session.name));
          if (unit) items.push(unit);
        }
      }
      const codexTmp = path.join(this.home, ".codex", ".tmp");
      for (const entry of await readdir(codexTmp)) {
        const full = path.join(codexTmp, entry.name);
        const unit = entry.isDirectory() ? await folderUnit(full) : await lstat(full).then((stat) => stat?.isFile() ? { path: full, size: stat.size, mtimeMs: stat.mtimeMs } : null);
        if (unit) items.push(unit);
      }
      due = items.filter((item) => old(item) && !context.protection.active.keys.has(path.basename(item.path)));
    } else if (key === "testLeftovers") {
      for (const name of ["e2e-results", "e2e-artifacts", "captures", "share-shots"]) await walkFiles(path.join(this.dataDir, name), { onFile: (file) => items.push(file) });
      due = items.filter(old);
    } else if (key === "caches") {
      for (const entry of await readdir(path.join(this.dataDir, "thumb-cache"))) {
        const unit = entry.isDirectory() ? await folderUnit(path.join(this.dataDir, "thumb-cache", entry.name)) : null;
        if (unit) items.push(unit);
      }
      await walkFiles(path.join(this.dataDir, "logo-thumbs"), { onFile: (file) => items.push(file) });
      const vite = await folderUnit(path.join(this.dataDir, "vite"));
      if (vite) items.push(vite);
      due = items.filter(old);
    } else if (key === "mobileBuilds") {
      items = await walkFiles(path.join(this.dataDir, "mobile-builds"), { depth: 0, match: (name) => /\.(apk|aab|ipa)$/.test(name) });
      const manifest = await fs.readFile(path.join(this.dataDir, "mobile-releases.json"), "utf8").then(JSON.parse).catch(() => ({}));
      const published = new Set(Object.values(manifest || {}).map((release) => release?.filename).filter(Boolean));
      const keep = setting?.keep ?? category.keep;
      const groups = new Map();
      for (const file of items) {
        const kind = path.extname(file.path) + (/-debug\./.test(file.path) ? "-debug" : "");
        groups.set(kind, [...(groups.get(kind) || []), file]);
      }
      for (const files of groups.values()) due.push(...files.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(keep).filter((file) => !published.has(path.basename(file.path))));
    } else if (key === "sharedTrash") {
      items = await walkFiles(path.join(this.dataDir, "project-files-trash"));
    }
    return { category, setting, items, due, compressed };
  }

  visibleKeys({ admin }) {
    return CATEGORIES.filter((category) => admin || category.scope === "profile").map((category) => category.key);
  }

  display(file, { admin }) {
    if (!admin) return path.basename(file);
    const home = this.home.endsWith(path.sep) ? this.home : `${this.home}${path.sep}`;
    return file.startsWith(home) ? `~/${file.slice(home.length)}` : file;
  }

  async context() {
    const generation = this.restoreGeneration;
    const [protection, transcripts, compressed] = await Promise.all([this.protection(), this.transcriptFiles(), this.transcriptFiles(".jsonl.gz")]);
    return { protection, transcripts, compressed, generation };
  }

  // Dry run: nothing changes. Returns usage per category and what a run would do.
  async plan({ profileId, admin = false, samples = false } = {}) {
    await this.load();
    const context = await this.context();
    const categories = [];
    for (const key of this.visibleKeys({ admin })) {
      const { category, setting, items, due, compressed } = await this.collect(key, { profileId, context });
      const usage = items.reduce((sum, item) => sum + item.size, 0) + compressed.reduce((sum, item) => sum + item.size, 0);
      const dueBytes = due.reduce((sum, item) => sum + item.size, 0);
      categories.push({
        key, scope: category.scope, action: category.action, irreplaceable: Boolean(category.irreplaceable),
        enabled: category.action === "info" ? null : Boolean(setting?.enabled), days: setting?.days ?? category.days ?? null, keep: setting?.keep ?? null,
        min: category.min ?? null, max: category.max ?? null,
        usageBytes: usage, files: items.reduce((sum, item) => sum + (item.files ?? 1), 0) + compressed.length, compressedBytes: compressed.reduce((sum, item) => sum + item.size, 0), compressedFiles: compressed.length,
        dueCount: due.length, dueBytes, estimatedFreedBytes: Math.round(category.action === "compress" ? dueBytes * COMPRESS_SAVING : dueBytes),
        samples: samples ? due.slice().sort((a, b) => b.size - a.size).slice(0, SAMPLE).map((item) => ({ path: this.display(item.path, { admin }), size: item.size, ageDays: Math.floor((this.now() - item.mtimeMs) / DAY), dir: Boolean(item.dir) })) : undefined,
      });
    }
    return { at: new Date(this.now()).toISOString(), categories };
  }

  async view({ profileId, admin }) {
    await this.load();
    const cacheKey = `${profileId}:${admin}`;
    if (!this.planCache || this.planCache.key !== cacheKey || this.now() - this.planCache.at > 10 * 60_000) {
      this.planCache = { key: cacheKey, at: this.now(), value: await this.plan({ profileId, admin }) };
    }
    const lastRun = [...this.state.runs].reverse().find((run) => admin || run.profileId === profileId || run.auto) || null;
    return { ...this.planCache.value, auto: this.state.auto, intervalHours: this.state.intervalHours, nextRunAt: this.state.auto ? this.nextRunAt() : null, lastRun: lastRun && this.publicRun(lastRun, { admin, profileId }), running: Boolean(this.running), admin };
  }

  publicRun(run, { admin, profileId }) {
    const categories = run.categories.filter((item) => admin || BY_KEY.get(item.key)?.scope === "profile" && item.profileId === profileId);
    return { at: run.at, auto: Boolean(run.auto), dryRun: Boolean(run.dryRun), categories: categories.map(({ key, done, freed, failed }) => ({ key, done, freed, failed })), freed: categories.reduce((sum, item) => sum + item.freed, 0) };
  }

  nextRunAt() {
    const last = [...(this.state?.runs || [])].reverse().find((run) => run.auto);
    const base = last ? Date.parse(last.at) : this.startedAt ?? this.now();
    return new Date(base + (last ? this.state.intervalHours * 3_600_000 : this.firstDelayMs ?? 3_600_000)).toISOString();
  }

  async apply(key, { profileId, context }) {
    const { category, setting, due } = await this.collect(key, { profileId, context });
    const result = { key, profileId: category.scope === "profile" ? profileId : null, done: 0, freed: 0, failed: 0 };
    if (category.action === "info" || !setting?.enabled) return result;
    for (const item of due) {
      try {
        // Re-check just before acting: a file touched since the plan is no longer idle.
        const stat = item.dir ? await folderUnit(item.path) : await lstat(item.path);
        if (!stat || (!item.dir && !stat.isFile()) || stat.mtimeMs !== item.mtimeMs || stat.size !== item.size) continue;
        const isUnreferenced = () => {
          const active = referenceKeys(Object.values(this.activeEntries()));
          return context.generation === this.restoreGeneration && !active.keys.has(ownerKey(item.path)) && !active.paths.has(item.path.replace(/\.gz$/, ""));
        };
        if ((category.action === "compress" || key === "oldCompressedTranscripts") && !isUnreferenced()) continue;
        if (category.action === "compress") {
          this.compressing = gzipFile(item.path, isUnreferenced);
          try { result.freed += (await this.compressing).freed; } finally { this.compressing = null; }
        }
        else { await fs.rm(item.path, { recursive: Boolean(item.dir), force: true }); result.freed += item.size; }
        result.done += 1;
      } catch { result.failed += 1; }
    }
    return result;
  }

  // keys: categories to run (defaults to all enabled the caller may run). profiles: whose profile data.
  async run({ keys = null, profileIds = [], admin = false, auto = false, dryRun = false, profileId = null } = {}) {
    if (this.running) throw new Error("Storage maintenance is already running.");
    this.running = (async () => {
      await this.load();
      const context = await this.context();
      const categories = [];
      for (const category of CATEGORIES) {
        if (category.action === "info" || (keys && !keys.includes(category.key))) continue;
        if (category.scope === "machine" && !admin) continue;
        const owners = category.scope === "profile" ? profileIds : [null];
        for (const owner of owners) {
          if (dryRun) {
            const { due, setting } = await this.collect(category.key, { profileId: owner, context });
            const bytes = setting?.enabled ? due.reduce((sum, item) => sum + item.size, 0) : 0;
            categories.push({ key: category.key, profileId: owner, done: setting?.enabled ? due.length : 0, freed: Math.round(category.action === "compress" ? bytes * COMPRESS_SAVING : bytes), failed: 0 });
          } else categories.push(await this.apply(category.key, { profileId: owner, context }));
        }
      }
      if (admin && !dryRun && (!keys || keys.includes("sharedTrash")) && this.sweepSharedTrash) {
        const result = await this.sweepSharedTrash();
        categories.push({ key: "sharedTrash", profileId: null, ...result });
      }
      const run = { at: new Date(this.now()).toISOString(), auto, dryRun, profileId, categories };
      this.state.runs = [...this.state.runs, run].slice(-10);
      await this.save();
      this.planCache = null;
      const freed = categories.reduce((sum, item) => sum + item.freed, 0);
      this.log(`${dryRun ? "dry run" : "run"}: ${categories.reduce((sum, item) => sum + item.done, 0)} item(s), ${Math.round(freed / 1e6)} MB${dryRun ? " would be" : ""} freed`);
      return run;
    })().finally(() => { this.running = null; });
    return this.running;
  }

  // The first automatic pass after install is a dry run: its report is visible a full interval before anything changes.
  async tick() {
    await this.load();
    if (!this.state.auto || this.running) return null;
    if (Date.parse(this.nextRunAt()) > this.now()) return null;
    const dryRun = !this.state.runs.some((run) => run.auto);
    const profileIds = (this.profiles() || []).map((profile) => profile.id).filter(Boolean);
    return this.run({ admin: true, auto: true, dryRun, profileIds });
  }

  start({ firstDelayMs = 3_600_000, everyMs = 15 * 60_000 } = {}) {
    this.startedAt = this.now();
    this.firstDelayMs = firstDelayMs;
    this.timer = setInterval(() => { this.tick().catch((error) => this.log(`failed: ${error.message}`)); }, everyMs);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  // Before an archived agent comes back, its compressed transcripts are restored so the engine can resume them.
  async inflate(entry) {
    this.restoreGeneration += 1;
    await this.compressing?.catch(() => {});
    const refs = referenceKeys([entry]);
    if (!refs.keys.size) return 0;
    let restored = 0;
    for (const file of await this.transcriptFiles(".jsonl.gz")) {
      if (!refs.keys.has(ownerKey(file.path))) continue;
      if (await gunzipFile(file.path)) restored += 1;
    }
    return restored;
  }
}

// Read a compressed transcript line by line (the app reads .jsonl.gz like the original).
export async function readGzipLines(file, onLine, { maxLineBytes = 2 * 1024 * 1024 } = {}) {
  await pipeline(createReadStream(file), createGunzip(), (stream) => readBoundedLines(stream, onLine, maxLineBytes));
}
