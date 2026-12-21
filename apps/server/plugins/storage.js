// SPDX-License-Identifier: AGPL-3.0-only
// Per-account JSON storage (bounded LRU cache) and sealed per-account secrets for plugins.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonFile, writeFileAtomic, writeJsonAtomic } from "../json-file.js";
import { open as openBox, seal } from "../vault.js";

export const SHARED_SEGMENT = ".instance";
const STORAGE_MAX_BYTES = 1024 * 1024;
const STORAGE_LARGE_BYTES = 50 * 1024 * 1024;
const STORAGE_CACHE_MAX_ENTRIES = 256;
const ACCOUNT_SECRET_NAME = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
const ACCOUNT_SECRET_MAX_CHARS = 16_000;
const ACCOUNT_SECRETS_MAX = 20;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// safeSegment never yields a leading dot, so no account id can collide with SHARED_SEGMENT (".instance").
const safeSegment = (value) => (
  /^[A-Za-z0-9_-]{1,80}$/.test(String(value))
    ? String(value)
    : crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 32)
);

export function storageKey(key) {
  if (typeof key !== "string" || !key || key.length > 200) {
    throw fail("Invalid storage key (at most 200 characters).");
  }
  return key;
}

export class PluginStorage {
  constructor({ rootDir, granted }) {
    this.rootDir = rootDir;
    this.granted = granted;
    this.cache = new Map();
    this.writes = new Map();
    this.key = null;
  }

  dir(...parts) { return path.join(this.rootDir, ...parts); }

  // One read or creation at a time; a failure is not kept, so the next call tries again.
  secretKey() {
    this.key ||= this.loadSecretKey().catch((error) => { this.key = null; throw error; });
    return this.key;
  }

  async loadSecretKey() {
    const file = this.dir("secret.key");
    const saved = await fs.readFile(file, "utf8").catch((error) => {
      // Any other error is not a missing key: a new one would make every saved secret unreadable for good.
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (saved !== null) return Buffer.from(saved.trim(), "base64");
    const key = crypto.randomBytes(32);
    await writeFileAtomic(file, key.toString("base64"));
    return key;
  }

  storageFile(pluginId, profileId) {
    const segment = profileId === SHARED_SEGMENT ? SHARED_SEGMENT : safeSegment(profileId);
    return this.dir("data", pluginId, segment, "storage.json");
  }

  // Accounts that keep data or secrets in this plugin: the ones an account-scoped background task runs for.
  async hasData(pluginId, profileId) {
    const files = [this.storageFile(pluginId, profileId), this.accountSecretsFile(pluginId, profileId)];
    const found = await Promise.all(files.map((file) => fs.access(file).then(() => true, () => false)));
    return found.includes(true);
  }

  // Serializes mutations per (pluginId, profileId) key and removes settled promises to keep memory bounded.
  enqueue(key, work) {
    const previous = this.writes.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(work);
    const tracked = next.catch(() => {}).finally(() => {
      if (this.writes.get(key) === tracked) this.writes.delete(key);
    });
    this.writes.set(key, tracked);
    return next;
  }

  cacheSet(key, data) {
    if (this.cache.has(key)) this.cache.delete(key);
    else if (this.cache.size >= STORAGE_CACHE_MAX_ENTRIES) {
      this.cache.delete(this.cache.keys().next().value);
    }
    this.cache.set(key, data);
  }

  async read(pluginId, profileId) {
    const key = `${pluginId}/${profileId}`;
    if (!this.cache.has(key)) {
      // Only a missing file is an empty storage: a failed read must not be saved over the real one.
      const data = await readJsonFile(this.storageFile(pluginId, profileId), {});
      this.cacheSet(key, data && typeof data === "object" ? data : {});
    } else {
      const data = this.cache.get(key);
      this.cacheSet(key, data);
    }
    return this.cache.get(key);
  }

  write(pluginId, profileId, change) {
    const key = `${pluginId}/${profileId}`;
    return this.enqueue(key, async () => {
      const data = structuredClone(await this.read(pluginId, profileId));
      change(data);
      const text = JSON.stringify(data);
      const isLarge = this.granted(pluginId).includes("storage:large");
      const maxBytes = isLarge ? STORAGE_LARGE_BYTES : STORAGE_MAX_BYTES;
      if (Buffer.byteLength(text) > maxBytes) {
        throw fail(isLarge ? "Stockage du plugin plein (50 Mo)." : "Stockage du plugin plein (1 Mo par compte).", 413);
      }
      await writeFileAtomic(this.storageFile(pluginId, profileId), text);
      this.cacheSet(key, data);
      return null;
    });
  }

  evictPlugin(pluginId) {
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${pluginId}/`)) this.cache.delete(key);
    }
  }

  accountSecretsFile(pluginId, profileId) {
    return this.dir("data", pluginId, safeSegment(profileId), "secrets.json");
  }

  // Import path: writes sealed account secrets directly without requiring a live plugin call context.
  async writeAccountSecret(pluginId, profileId, name, value) {
    const file = this.accountSecretsFile(pluginId, profileId);
    const boxes = (await readJsonFile(file, {})) || {};
    if (boxes[name]) return;
    boxes[name] = seal(await this.secretKey(), value);
    await writeJsonAtomic(file, boxes, { space: 0, newline: false });
  }

  // Uninstalling always wipes account secrets, even when plugin data is trashed or kept.
  async purgeAccountSecrets(pluginId) {
    const root = this.dir("data", pluginId);
    const accounts = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      accounts.filter((entry) => entry.isDirectory()).map((entry) => fs.rm(path.join(root, entry.name, "secrets.json"), { force: true })),
    );
  }

  async accountSecret(pluginId, profileId, op, { name, value } = {}) {
    if (!profileId) throw fail("No account in a background task: no account secrets.", 400);
    if (typeof name !== "string" || !ACCOUNT_SECRET_NAME.test(name)) throw fail("Invalid secret name.", 400);
    if (op === "set" && (typeof value !== "string" || !value || value.length > ACCOUNT_SECRET_MAX_CHARS)) {
      throw fail(`Invalid secret: text of 1 to ${ACCOUNT_SECRET_MAX_CHARS} characters.`, 400);
    }
    const file = this.accountSecretsFile(pluginId, profileId);
    const run = async () => {
      const boxes = (await readJsonFile(file, {})) || {};
      if (op === "get") return boxes[name] ? openBox(await this.secretKey(), boxes[name]) : null;
      if (op === "set") {
        if (!boxes[name] && Object.keys(boxes).length >= ACCOUNT_SECRETS_MAX) {
          throw fail(`${ACCOUNT_SECRETS_MAX} secrets au plus par compte.`, 413);
        }
        boxes[name] = seal(await this.secretKey(), value);
      } else {
        delete boxes[name];
      }
      await writeJsonAtomic(file, boxes, { space: 0, newline: false });
      return null;
    };
    return op === "get" ? run() : this.enqueue(`${pluginId}/${profileId}/secrets`, run);
  }
}
