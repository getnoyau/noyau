// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 8192;
const EXPIRY_WARNING_MS = 10 * 60 * 1000;

export function credentialExpiry(value) {
  const nested = [value?.claudeAiOauth, value?.tokens, value?.credentials, value];
  for (const item of nested) {
    if (!item || typeof item !== "object") continue;
    const raw = item.expiresAt ?? item.expires_at ?? item.expiry_date ?? item.expires;
    if (raw != null) {
      const number = Number(raw);
      const time = Number.isFinite(number) ? (number < 1e11 ? number * 1000 : number) : Date.parse(raw);
      if (Number.isFinite(time) && time >= 0) return time;
    }
    if (typeof item.access_token === "string") {
      try {
        const payload = JSON.parse(Buffer.from(item.access_token.split(".")[1], "base64url").toString());
        if (Number.isFinite(payload.exp) && payload.exp >= 0) return payload.exp * 1000;
      } catch {}
    }
  }
  return null;
}

export class CredentialMirror {
  constructor(root, { interval = 60_000, now = Date.now, enabled = () => true, onExpiring = () => {} } = {}) {
    this.root = path.resolve(root);
    this.entries = new Map();
    this.now = now; this.enabled = enabled; this.onExpiring = onExpiring;
    this.notified = new Set();
    this.alertRoot = path.join(this.root, ".alerts");
    this.watchers = new Map();
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.root, 0o700);
    fs.mkdirSync(this.alertRoot, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.alertRoot, 0o700);
    this.indexPath = path.join(this.root, ".index.json");
    this.loadIndex();
    this.timer = setInterval(() => this.refreshAll(), interval);
    this.timer.unref();
  }

  loadIndex() {
    let records;
    try { records = JSON.parse(fs.readFileSync(this.indexPath, "utf8")); } catch { return; }
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (!record || typeof record.source !== "string" || !path.isAbsolute(record.source) || !["claude", "codex", "antigravity"].includes(record.engine)) continue;
      const source = path.resolve(record.source);
      const target = path.join(this.root, `${crypto.createHash("sha256").update(source).digest("hex")}.json`);
      this.entries.set(source, { target, size: 0, content: null, ready: false, engine: record.engine, expiry: null, failure: null });
      this.watch(path.dirname(source));
      if (this.enabled()) this.refresh(source);
    }
  }

  saveIndex() {
    const records = [...this.entries].filter(([, entry]) => entry.engine).map(([source, entry]) => ({ source, engine: entry.engine }));
    const temporary = `${this.indexPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(records), { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, this.indexPath);
  }

  file(source, engine = null) {
    source = path.resolve(source);
    if (!this.entries.has(source)) {
      const target = path.join(this.root, `${crypto.createHash("sha256").update(source).digest("hex")}.json`);
      this.entries.set(source, { target, size: 0, content: null, ready: false, engine, expiry: null, failure: null });
      this.watch(path.dirname(source));
      this.saveIndex();
    }
    if (engine && this.entries.get(source).engine !== engine) { this.entries.get(source).engine = engine; this.saveIndex(); }
    this.refresh(source);
    const entry = this.entries.get(source);
    return entry.ready ? entry.target : null;
  }

  assertFresh(source, engine) {
    if (!this.enabled()) throw Object.assign(new Error("Engine account sharing is disabled."), { statusCode: 403, code: "SHARED_CREDENTIAL_DISABLED" });
    this.file(source, engine);
    const entry = this.entries.get(path.resolve(source));
    if (entry?.failure) {
      throw Object.assign(new Error(`The shared ${engine} account is unavailable: its credentials cannot be copied safely. Ask an administrator to check its sign-in.`), { statusCode: 409, code: "SHARED_CREDENTIAL_UNAVAILABLE" });
    }
    if (entry?.ready && entry.expiry != null && entry.expiry <= this.now() + EXPIRY_WARNING_MS) {
      throw Object.assign(new Error(`The shared ${engine} account is about to expire or has already expired. Ask an administrator to open an agent with this account to renew it.`), { statusCode: 409, code: "SHARED_CREDENTIAL_EXPIRED" });
    }
    return entry?.ready ? entry.target : null;
  }

  watch(dir) {
    if (this.watchers.has(dir)) return;
    try {
      const watcher = fs.watch(dir, () => { if (this.enabled()) for (const source of this.entries.keys()) if (path.dirname(source) === dir) this.refresh(source); });
      watcher.on("error", () => { watcher.close(); this.watchers.delete(dir); });
      watcher.unref();
      this.watchers.set(dir, watcher);
    } catch { /* The periodic retry also handles directories created later. */ }
  }

  expiryFor(source) {
    return this.entries.get(path.resolve(source))?.expiry ?? null;
  }

  refreshAll() {
    if (!this.enabled()) return;
    for (const source of this.entries.keys()) { this.watch(path.dirname(source)); this.refresh(source); }
  }

  refresh(source) {
    const entry = this.entries.get(source);
    try {
      const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
      const sourceFd = fs.openSync(source, flags);
      let input;
      try {
        const stat = fs.fstatSync(sourceFd);
        if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Invalid credential file");
        if (process.platform === "linux" && fs.realpathSync(`/proc/self/fd/${sourceFd}`) !== source) throw new Error("Credential path is redirected");
        input = fs.readFileSync(sourceFd);
      } finally { fs.closeSync(sourceFd); }
      if (input.length > MAX_BYTES) throw new Error("Credential exceeds mirror size limit");
      const parsed = JSON.parse(input.toString("utf8"));
      entry.expiry = credentialExpiry(parsed);
      entry.failure = null;
      if (entry.engine && entry.expiry != null && entry.expiry <= this.now() + EXPIRY_WARNING_MS) {
        const key = `${source}:${entry.expiry}`;
        if (!this.notified.has(key)) {
          this.notified.add(key);
          const marker = path.join(this.alertRoot, crypto.createHash("sha256").update(key).digest("hex"));
          const mark = () => { try { const fd = fs.openSync(marker, "wx", 0o600); fs.closeSync(fd); } catch (error) { if (error.code !== "EEXIST") this.notified.delete(key); } };
          try {
            if (!fs.existsSync(marker)) {
              const result = this.onExpiring(entry.engine, entry.expiry, source);
              if (result && typeof result.then === "function") result.then(mark, () => this.notified.delete(key));
              else mark();
            }
          } catch { this.notified.delete(key); }
        }
      }
      if (entry.ready && entry.content?.equals(input)) return;
      const targetFlags = fs.constants.O_RDWR | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0);
      const fd = fs.openSync(entry.target, targetFlags, 0o600);
      let size;
      try {
        fs.fchmodSync(fd, 0o600);
        const existing = fs.fstatSync(fd).size;
        if (existing > MAX_BYTES) throw new Error("Credential mirror exceeds size limit");
        size = Math.max(entry.size, existing > 4096 || input.length > 4096 ? 8192 : 4096);
        const page = Buffer.alloc(size, 0x20);
        input.copy(page);
        if (fs.writeSync(fd, page, 0, page.length, 0) !== page.length) throw new Error("Incomplete credential mirror write");
      } finally { fs.closeSync(fd); }
      entry.size = size; entry.content = input; entry.ready = true;
    } catch (error) {
      entry.failure = error.code || "INVALID";
      if (error.code === "ENOENT" && entry.ready) {
        try {
          const fd = fs.openSync(entry.target, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW || 0));
          try { const page = Buffer.alloc(entry.size, 0x20); page.write("{}"); fs.writeSync(fd, page, 0, page.length, 0); } finally { fs.closeSync(fd); }
        } catch {}
        entry.ready = false; entry.content = null;
      }
    }
  }

  close() {
    clearInterval(this.timer);
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }
}
