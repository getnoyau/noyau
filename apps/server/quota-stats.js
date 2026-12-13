// SPDX-License-Identifier: AGPL-3.0-only
import { readBoundedLines } from "./bounded-lines.js";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";
import os from "node:os";
import { usageFromLine } from "./autonomy-estimate.js";
import { writeJsonAtomic } from "./json-file.js";

const HOUR_MS = 3_600_000;
const CHUNK_BYTES = 1024 * 1024;
// Some transcripts have lines of hundreds of MB (images, request blobs): none carries a counter.
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const STATE_VERSION = 1;
const SAVE_EVERY_MS = 60_000;
const MAX_SUB_ITEMS = 40;
const PROVIDERS = ["claude", "codex", "antigravity"];

const MEMORY_MARK = /(?:\[noyau:memory\]|M(?:É|\\u00c9)MOIRE NOYAU COMMUNE)[\s\S]{0,500}?\bmemory (noyau-[a-z0-9-]+?) read\b/;
const MARK_BYTES = Buffer.from("[noyau:memory]");
const LEGACY_MARK_BYTES = Buffer.from("NOYAU COMMUNE");
const USAGE_BYTES = Buffer.from('"usage"');
const TOKEN_COUNT_BYTES = Buffer.from('"token_count"');
const SESSION_META_BYTES = Buffer.from('"session_meta"');
const TURN_CONTEXT_BYTES = Buffer.from('"turn_context"');
const SCRIPTED_ENTRIES = new Set(["sdk-cli", "codex_exec", "exec"]);

// Noyau injects the agent's memory id into its system prompt: proof written by the transcript itself.
export function agentMarker(line, provider) {
  if (provider === "claude") {
    if (!line.includes('"prompt_snapshot"')) return null;
  } else if (provider === "codex") {
    // A quote in a message or tool output is not proof: only the developer message counts.
    if (!line.includes('"role":"developer"')) return null;
  }
  return line.match(MEMORY_MARK)?.[1] || null;
}

// First line of a Codex file: only these fields are kept, never the instructions.
export function parseCodexMeta(line) {
  if (!line.includes('"session_meta"')) return null;
  let payload;
  try { payload = JSON.parse(line)?.payload; } catch { return null; }
  if (!payload) return null;
  const spawned = payload.source?.subagent?.thread_spawn || null;
  return {
    thread: payload.id || null,
    cwd: payload.cwd || null,
    entry: payload.originator || null,
    parent: spawned?.parent_thread_id || null,
    desc: spawned?.agent_path ? String(spawned.agent_path).split("/").pop() : null,
    type: spawned?.agent_nickname || spawned?.agent_role || null,
  };
}

function readVarint(buffer, start) {
  let value = 0;
  let scale = 1;
  let index = start;
  while (index < buffer.length) {
    const byte = buffer[index++];
    value += (byte & 0x7f) * scale;
    if (!(byte & 0x80)) return [value, index];
    scale *= 128;
    if (scale > 2 ** 63) return null;
  }
  return null;
}

function protoFields(buffer) {
  const fields = [];
  let index = 0;
  while (index < buffer.length) {
    const tag = readVarint(buffer, index);
    if (!tag) return null;
    index = tag[1];
    const field = Math.floor(tag[0] / 8);
    const wire = tag[0] % 8;
    if (field === 0) return null;
    if (wire === 0) {
      const read = readVarint(buffer, index);
      if (!read) return null;
      fields.push([field, read[0]]);
      index = read[1];
    } else if (wire === 2) {
      const size = readVarint(buffer, index);
      if (!size || size[1] + size[0] > buffer.length) return null;
      fields.push([field, buffer.subarray(size[1], size[1] + size[0])]);
      index = size[1] + size[0];
    } else if (wire === 1) index += 8;
    else if (wire === 5) index += 4;
    else return null;
  }
  return fields;
}

// steps.metadata column: field 1 = creation date, field 9 = usage (2 input, 3 output, 4 cache write, 5 cache read, 7 response id).
export function decodeAntigravityStep(buffer) {
  const fields = protoFields(buffer);
  if (!fields) return null;
  const usageBytes = fields.find(([field, value]) => field === 9 && Buffer.isBuffer(value))?.[1];
  const stamp = fields.find(([field, value]) => field === 1 && Buffer.isBuffer(value))?.[1];
  if (!usageBytes || !stamp) return null;
  const seconds = protoFields(stamp)?.find(([field]) => field === 1)?.[1];
  const usage = new Map(protoFields(usageBytes) || []);
  const id = usage.get(7);
  // Response ids were "bot-…" until late November 2026, then opaque tokens: any printable id identifies the response.
  if (!seconds || !Buffer.isBuffer(id) || !/^[\x21-\x7e]{4,}$/.test(id.toString("latin1"))) return null;
  const num = (field) => (typeof usage.get(field) === "number" ? usage.get(field) : 0);
  return { id: id.toString("latin1"), at: seconds * 1000, fresh: num(2) + num(3) + num(4), cached: num(5), input: num(2), output: num(3), cacheWrite: num(4) };
}

// mode=ro creates -wal/-shm next to an idle database: it is only opened that way if a live writer already created them.
const SQLITE_READER = String.raw`
import base64, json, os, re, sqlite3, sys, urllib.parse
for line in sys.stdin:
    req = json.loads(line)
    db_path = req["path"]
    out = {"path": db_path, "rows": []}
    try:
        wal, shm = db_path + "-wal", db_path + "-shm"
        live = os.path.exists(wal) and os.path.getsize(wal) > 0 and os.path.exists(shm)
        uri = "file:" + urllib.parse.quote(db_path) + ("?mode=ro" if live else "?immutable=1")
        db = sqlite3.connect(uri, uri=True, timeout=1)
        blob = db.execute("select data from trajectory_metadata_blob limit 1").fetchone()
        found = re.search(rb"file://(/[^\x00-\x1f\"]+)", blob[0]) if blob and blob[0] else None
        if found: out["cwd"] = urllib.parse.unquote(found.group(1).decode("utf8", "ignore"))
        gen = db.execute("select data from gen_metadata where instr(data, ?) > 0 limit 1", (b"root_cascade_id",)).fetchone()
        found = re.search(rb"root_cascade_id\x12.([0-9a-f-]{36})", gen[0], re.S) if gen else None
        if found: out["root"] = found.group(1).decode()
        markers = (b"[noyau:memory]", "MÉMOIRE NOYAU COMMUNE".encode())
        first = db.execute("select data from gen_metadata where instr(data, ?) > 0 or instr(data, ?) > 0 order by idx limit 1", markers).fetchone()
        found = re.search(b"(?:" + b"|".join(map(re.escape, markers)) + b")" + rb"[\s\S]{0,500}?\bmemory (noyau-[a-z0-9-]+?) read\b", first[0]) if first else None
        if found: out["marker"] = found.group(1).decode()
        for idx, metadata in db.execute("select idx, metadata from steps where idx > ? and length(metadata) > 0 order by idx", (req["after"],)):
            out["rows"].append([idx, base64.b64encode(metadata).decode()])
        db.close()
    except Exception as error:
        out["error"] = type(error).__name__
    print(json.dumps(out), flush=True)
`;

async function pathStat(file) {
  return fs.stat(file).catch(() => null);
}

export class QuotaStatsScanner {
  constructor({
    claudeRoot = path.join(os.homedir(), ".claude", "projects"),
    claudeAccountsRoot = path.join(os.homedir(), ".local", "share", "noyau", "claude-accounts"),
    codexRoot = path.join(os.homedir(), ".codex", "sessions"),
    antigravityRoot = path.join(os.homedir(), ".gemini", "antigravity-cli", "conversations"),
    proxyWorkdir = path.join(os.homedir(), ".local", "state", "llm-proxy", "work"),
    proxyState = path.join(os.homedir(), ".local", "state", "llm-proxy", "state.json"),
    stateDir,
    python = "python3",
    now = () => Date.now(),
  }) {
    Object.assign(this, { claudeRoot, claudeAccountsRoot, codexRoot, antigravityRoot, proxyWorkdir, proxyState, python, now });
    this.extraClaudeRoots = [];
    this.stateFile = stateDir ? path.join(stateDir, "state.json") : null;
    this.seenFile = stateDir ? path.join(stateDir, "seen.log") : null;
    this.files = new Map();
    this.seen = new Map();
    this.pendingSeen = new Map();
    this.seenBytes = 0;
    this.lastScan = null;
    this.progress = null;
    this.proxyRequests = null;
    this.scanning = null;
    this.savedAt = 0;
    this.antigravityError = null;
    // Per-model breakdown catch-up: ids already seen, kept apart from the main tracking so as not to skew the totals.
    this.backfillSeen = new Map();
  }

  async load() {
    if (!this.stateFile) return;
    const saved = await fs.readFile(this.stateFile, "utf8").then(JSON.parse).catch(() => null);
    if (saved?.version !== STATE_VERSION) return;
    this.files = new Map(Object.entries(saved.files || {}));
    this.lastScan = saved.lastScan || null;
    this.antigravityError = this.lastScan?.antigravityError || null;
    await this.readProxyRequests();
    this.seenBytes = Number(saved.seenBytes || 0);
    // state.json is authoritative: ids written after it match lines that will be re-read.
    const raw = await fs.readFile(this.seenFile).catch(() => null);
    if (!raw) { this.seenBytes = 0; return; }
    if (raw.length > this.seenBytes) await fs.truncate(this.seenFile, this.seenBytes).catch(() => {});
    for (const line of raw.subarray(0, this.seenBytes).toString("utf8").split("\n")) {
      const tab = line.indexOf("\t");
      if (tab > 0) this.seen.set(line.slice(0, tab), Number(line.slice(tab + 1)));
    }
  }

  async save() {
    if (!this.stateFile) return;
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true, mode: 0o700 });
    if (this.pendingSeen.size) {
      const text = [...this.pendingSeen].map(([id, fresh]) => `${id}\t${fresh}\n`).join("");
      await fs.appendFile(this.seenFile, text, { mode: 0o600 });
      this.seenBytes += Buffer.byteLength(text);
      this.pendingSeen.clear();
    }
    await writeJsonAtomic(this.stateFile, { version: STATE_VERSION, lastScan: this.lastScan, seenBytes: this.seenBytes, files: Object.fromEntries(this.files) }, { space: 0, newline: false });
    this.savedAt = this.now();
  }

  // Map interface seen by usageFromLine: each new id also goes into the disk journal.
  get seenTracker() {
    const { seen, pendingSeen } = this;
    return {
      get: (id) => seen.get(id),
      set: (id, fresh) => { seen.set(id, fresh); pendingSeen.set(id, fresh); },
    };
  }

  add(state, usage) {
    const hour = String(Math.floor(usage.at / HOUR_MS));
    const bucket = state.h[hour] || (state.h[hour] = [0, 0, 0]);
    bucket[0] += usage.fresh;
    bucket[1] += usage.cached;
    bucket[2] += usage.messages;
    state.firstAt = Math.min(state.firstAt ?? usage.at, usage.at);
    state.lastAt = Math.max(state.lastAt ?? usage.at, usage.at);
    addModelUsage(state, usage);
  }

  // Files read before the per-model breakdown: re-read once from the start to the offset, without touching totals already counted.
  async backfillModels(file, state) {
    state.uv = 1;
    state.u = {};
    if (!state.offset) return;
    const temp = { provider: state.provider, previous: null, model: null };
    const stream = createReadStream(file, { start: 0, end: state.offset - 1 });
    try {
      await readBoundedLines(stream, (line) => {
        if (state.provider === "codex" && line.includes('"turn_context"')) { temp.model = codexModel(line) || temp.model; return; }
        const usage = usageFromLine(line, temp, this.backfillSeen);
        if (usage) addModelUsage(state, usage);
      }, MAX_LINE_BYTES);
    } catch { state.u = {}; }
  }

  // Filter on bytes before decoding: most lines are not needed, and decoding them costs most of the memory.
  wanted(line, state) {
    if (line.includes(MARK_BYTES) || line.includes(LEGACY_MARK_BYTES)) return !state.marker;
    if (state.provider === "claude") return line.includes(USAGE_BYTES) || !state.cwd || !state.entry;
    return line.includes(TOKEN_COUNT_BYTES) || line.includes(TURN_CONTEXT_BYTES) || (!state.metaRead && line.includes(SESSION_META_BYTES));
  }

  consumeLine(lineBuffer, state) {
    if (!this.wanted(lineBuffer, state)) return;
    const line = lineBuffer.toString("utf8");
    if (state.provider === "codex" && !state.metaRead) {
      const meta = parseCodexMeta(line);
      if (meta) {
        Object.assign(state, meta, { sub: Boolean(meta.parent), metaRead: true });
        return;
      }
    }
    if (state.provider === "claude" && (!state.cwd || !state.entry)) {
      state.cwd ||= line.match(/"cwd":"((?:[^"\\]|\\.)*)"/)?.[1]?.replace(/\\(.)/g, "$1") || null;
      state.entry ||= line.match(/"entrypoint":"([a-z-]+)"/)?.[1] || null;
    }
    if (state.provider === "codex" && line.includes('"turn_context"')) { state.model = codexModel(line) || state.model; return; }
    if (!state.marker && (line.includes("[noyau:memory]") || line.includes("NOYAU COMMUNE"))) state.marker = agentMarker(line, state.provider);
    const usage = usageFromLine(line, state, this.seenTracker);
    if (usage) this.add(state, usage);
  }

  newFileState(provider, file) {
    const nested = file.includes(`${path.sep}subagents${path.sep}`);
    const state = { provider, size: 0, mtimeMs: 0, offset: 0, previous: null, h: {}, u: {}, uv: 1, sub: nested, cwd: null, entry: null, marker: null };
    if (provider === "claude") {
      const root = [this.claudeRoot, ...this.extraClaudeRoots].find((item) => file.startsWith(`${item}${path.sep}`)) || this.claudeRoot;
      const [session] = path.relative(root, file).split(path.sep).slice(1);
      state.session = String(session).replace(/\.jsonl$/, "");
    } else state.thread = file.match(/([0-9a-f-]{36})\.jsonl$/)?.[1] || null;
    return state;
  }

  async readSubagentMeta(file, state) {
    if (state.provider !== "claude" || !state.sub || state.metaRead) return;
    const meta = await fs.readFile(file.replace(/\.jsonl$/, ".meta.json"), "utf8").then(JSON.parse).catch(() => null);
    state.metaRead = true;
    if (!meta) return;
    state.desc = typeof meta.description === "string" ? meta.description.slice(0, 160) : null;
    state.type = typeof meta.agentType === "string" ? meta.agentType.slice(0, 60) : null;
  }

  async scanTextFile(file, provider) {
    const stat = await pathStat(file);
    if (!stat) return 0;
    let state = this.files.get(file);
    if (state && state.uv !== 1) await this.backfillModels(file, state);
    if (state && stat.size === state.size && stat.mtimeMs === state.mtimeMs) return 0;
    if (!state) {
      state = this.newFileState(provider, file);
      this.files.set(file, state);
    } else if (stat.size < state.offset) {
      // File rewritten. Claude stays protected by its ids; Codex recounts from zero.
      state.offset = 0;
      state.previous = null;
      if (provider === "codex") { state.h = {}; state.u = {}; }
    }
    await this.readSubagentMeta(file, state);
    const handle = await fs.open(file, "r").catch(() => null);
    if (!handle) return 0;
    let read = 0;
    try {
      let position = state.offset;
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      const parts = [];
      let partBytes = 0;
      let skipping = false;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, position);
        if (!bytesRead) break;
        position += bytesRead;
        read += bytesRead;
        let start = 0;
        for (;;) {
          const end = buffer.indexOf(10, start);
          if (end < 0 || end >= bytesRead) break;
          if (skipping) skipping = false;
          else if (parts.length) {
            parts.push(buffer.subarray(start, end));
            this.consumeLine(Buffer.concat(parts), state);
          } else this.consumeLine(buffer.subarray(start, end), state);
          state.offset += partBytes + (end - start) + 1;
          parts.length = 0;
          partBytes = 0;
          start = end + 1;
        }
        if (start < bytesRead) {
          partBytes += bytesRead - start;
          if (partBytes > MAX_LINE_BYTES) {
            skipping = true;
            parts.length = 0;
          } else if (!skipping) parts.push(Buffer.from(buffer.subarray(start, bytesRead)));
        }
      }
      state.size = stat.size;
      state.mtimeMs = stat.mtimeMs;
    } finally {
      await handle.close();
    }
    return read;
  }

  async accountRoots() {
    if (!this.claudeAccountsRoot) return [];
    const entries = await fs.readdir(this.claudeAccountsRoot, { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isDirectory() && /^claude-[a-f0-9]{24}$/.test(entry.name)).map((entry) => path.join(this.claudeAccountsRoot, entry.name, "projects"));
  }

  async listJsonl(root) {
    const entries = await fs.readdir(root, { recursive: true }).catch(() => []);
    const files = [];
    for (const entry of entries) {
      if (!entry.endsWith(".jsonl") || entry.endsWith(`${path.sep}journal.jsonl`)) continue;
      const file = path.join(root, entry);
      const stat = await pathStat(file);
      if (stat?.isFile()) files.push({ file, mtimeMs: stat.mtimeMs });
    }
    // Oldest to newest: a response copied by a resume stays with the original conversation.
    return files.sort((a, b) => a.mtimeMs - b.mtimeMs).map((item) => item.file);
  }

  async listAntigravity() {
    const names = await fs.readdir(this.antigravityRoot).catch(() => []);
    const changed = [];
    for (const name of names) {
      if (!name.endsWith(".db")) continue;
      const file = path.join(this.antigravityRoot, name);
      const stat = await pathStat(file);
      if (!stat) continue;
      const wal = await pathStat(`${file}-wal`);
      const signature = `${stat.size}:${stat.mtimeMs}:${wal?.size || 0}:${wal?.mtimeMs || 0}`;
      const state = this.files.get(file);
      if (!state || state.signature !== signature) changed.push({ file, signature });
    }
    return changed;
  }

  // The service's Node runtime has no SQLite: python3 reads the databases, one process per pass.
  async scanAntigravity() {
    const changed = await this.listAntigravity();
    if (!changed.length) return 0;
    const pending = new Map(changed.map((item) => [item.file, item.signature]));
    const child = spawn(this.python, ["-I", "-S", "-c", SQLITE_READER], { stdio: ["pipe", "pipe", "ignore"] });
    const failed = new Promise((resolve) => child.once("error", (error) => resolve(error)));
    child.stdin.on("error", () => {});
    const lines = createInterface({ input: child.stdout });
    const tracker = this.seenTracker;
    let errors = 0;
    const work = (async () => {
      for await (const line of lines) {
        let result;
        try { result = JSON.parse(line); } catch { continue; }
        let state = this.files.get(result.path);
        if (!state) {
          state = { provider: "antigravity", h: {}, u: {}, uv: 1, sub: false, cwd: null, entry: "cli", marker: null, lastIdx: -1 };
          this.files.set(result.path, state);
        }
        if (result.error) { errors += 1; continue; }
        const conversation = path.basename(result.path, ".db");
        state.thread = conversation;
        state.cwd = result.cwd || state.cwd;
        state.marker = result.marker || state.marker;
        if (result.root && result.root !== conversation) {
          state.sub = true;
          state.parent = result.root;
        }
        for (const [index, encoded] of result.rows) {
          state.lastIdx = Math.max(state.lastIdx, index);
          const step = decodeAntigravityStep(Buffer.from(encoded, "base64"));
          if (!step) continue;
          const key = `ag:${step.id}`;
          const known = tracker.get(key);
          if (known !== undefined && step.fresh <= known) continue;
          tracker.set(key, step.fresh);
          const fresh = step.fresh - (known || 0);
          const split = known === undefined ? { input: step.input, output: step.output, cacheWrite: step.cacheWrite, cacheRead: step.cached } : { input: 0, output: fresh, cacheWrite: 0, cacheRead: 0 };
          this.add(state, { at: step.at, fresh, cached: known === undefined ? step.cached : 0, messages: known === undefined ? 1 : 0, modelId: "antigravity", split });
        }
        state.signature = pending.get(result.path);
      }
    })();
    // A step can receive its usage after its creation: the latest ones are re-read.
    for (const { file } of changed) child.stdin.write(`${JSON.stringify({ path: file, after: Math.max(-1, (this.files.get(file)?.lastIdx ?? -1) - 8) })}\n`);
    child.stdin.end();
    const outcome = await Promise.race([work.then(() => null), failed]);
    this.antigravityError = outcome ? "python3-missing" : errors ? `read-errors:${errors}` : null;
    return changed.length;
  }

  async readProxyRequests() {
    const state = await fs.readFile(this.proxyState, "utf8").then(JSON.parse).catch(() => null);
    if (!state) { this.proxyRequests = null; return; }
    // Only timestamps are taken: the reason/lastError fields of this file contain request text.
    this.proxyRequests = Object.fromEntries(["claude", "codex", "antigravity"].map((id) => [id, (state[id]?.requests || []).filter(Number.isFinite)]));
  }

  // One pass at a time: unchanged files cost only a stat.
  scan() {
    if (this.scanning) return this.scanning;
    this.scanning = this.runScan().finally(() => { this.scanning = null; this.progress = null; });
    return this.scanning;
  }

  async runScan() {
    const startedAt = Date.now();
    let bytes = 0;
    // Each Noyau Claude account keeps its conversations in its own folder.
    this.extraClaudeRoots = await this.accountRoots();
    const claude = (await Promise.all([this.claudeRoot, ...this.extraClaudeRoots].map((root) => this.listJsonl(root)))).flat();
    const codex = await this.listJsonl(this.codexRoot);
    const total = claude.length + codex.length;
    let done = 0;
    this.progress = { done, total };
    for (const [provider, list] of [["claude", claude], ["codex", codex]]) {
      for (const file of list) {
        bytes += await this.scanTextFile(file, provider);
        done += 1;
        this.progress = { done, total };
        // An interrupted first scan does not restart from zero.
        if (this.now() - this.savedAt > SAVE_EVERY_MS) await this.save();
      }
    }
    const databases = await this.scanAntigravity();
    await this.readProxyRequests();
    this.lastScan = { at: new Date(this.now()).toISOString(), ms: Date.now() - startedAt, bytes, files: this.files.size, databases, antigravityError: this.antigravityError };
    await this.save();
    return this.lastScan;
  }

  models({ from, to }) {
    if (!this.lastScan) return { status: "pending", progress: this.progress };
    return { status: "ok", scannedAt: this.lastScan.at, scanning: Boolean(this.scanning), ...aggregateModelUsage({ files: this.files, from, to }) };
  }

  query({ from, to, registry }) {
    if (!this.lastScan) return { status: "pending", progress: this.progress };
    return {
      status: "ok",
      scannedAt: this.lastScan.at,
      scanMs: this.lastScan.ms,
      scanning: Boolean(this.scanning),
      ...aggregateQuotaStats({ files: this.files, registry, from, to, proxyWorkdir: this.proxyWorkdir, proxyRequests: this.proxyRequests, antigravityError: this.antigravityError }),
    };
  }
}

function codexModel(line) {
  try {
    const entry = JSON.parse(line);
    return entry?.type === "turn_context" && typeof entry.payload?.model === "string" ? entry.payload.model.toLowerCase().slice(0, 80) : null;
  } catch { return null; }
}

// u[hour][model] = [input, output, cache write, cache read, messages].
function addModelUsage(state, usage) {
  if (!usage.split || state.uv !== 1) return;
  const hour = String(Math.floor(usage.at / HOUR_MS));
  const models = (state.u ||= {})[hour] ||= {};
  const row = models[usage.modelId || ""] ||= [0, 0, 0, 0, 0];
  row[0] += usage.split.input;
  row[1] += usage.split.output;
  row[2] += usage.split.cacheWrite;
  row[3] += usage.split.cacheRead;
  row[4] += usage.messages;
}

const dayKey = (start) => {
  const date = new Date(start);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

// Tokens per provider and model over [from, to). What the breakdown does not cover (files gone before it) stays "unbroken down".
function aggregateModelUsage({ files, from, to }) {
  const models = new Map();
  const unsplit = new Map();
  const daily = {};
  for (const state of files.values()) {
    for (const [hour, bucket] of Object.entries(state.h || {})) {
      const start = Number(hour) * HOUR_MS;
      if (start + HOUR_MS <= from || start >= to) continue;
      const day = (daily[dayKey(start)] ||= {});
      let splitFresh = 0;
      let splitCached = 0;
      for (const [model, row] of Object.entries(state.u?.[hour] || {})) {
        const key = `${state.provider}\t${model}`;
        const total = models.get(key) || { provider: state.provider, model, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, messages: 0 };
        total.input += row[0]; total.output += row[1]; total.cacheWrite += row[2]; total.cacheRead += row[3]; total.messages += row[4];
        models.set(key, total);
        const cell = (day[key] ||= [0, 0, 0, 0]);
        cell[0] += row[0]; cell[1] += row[1]; cell[2] += row[2]; cell[3] += row[3];
        splitFresh += row[0] + row[1] + row[2];
        splitCached += row[3];
      }
      const fresh = Math.max(0, bucket[0] - splitFresh);
      const cached = Math.max(0, bucket[1] - splitCached);
      if (!fresh && !cached) continue;
      const rest = unsplit.get(state.provider) || { provider: state.provider, fresh: 0, cached: 0 };
      rest.fresh += fresh; rest.cached += cached;
      unsplit.set(state.provider, rest);
      const key = `${state.provider}\t*`;
      const cell = (day[key] ||= [0, 0, 0, 0]);
      cell[0] += fresh; cell[3] += cached;
    }
  }
  return { models: [...models.values()], unsplit: [...unsplit.values()], daily };
}

const emptyUsage = () => ({ fresh: 0, cached: 0, messages: 0 });
function addUsage(target, usage) {
  target.fresh += usage.fresh;
  target.cached += usage.cached;
  target.messages += usage.messages;
}

function usageBetween(state, from, to, daily) {
  const total = emptyUsage();
  for (const [hour, bucket] of Object.entries(state.h || {})) {
    const start = Number(hour) * HOUR_MS;
    if (start + HOUR_MS <= from || start >= to) continue;
    total.fresh += bucket[0];
    total.cached += bucket[1];
    total.messages += bucket[2];
    if (daily) {
      const date = new Date(start);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const day = daily[key] || (daily[key] = { fresh: 0, cached: 0 });
      day.fresh += bucket[0];
      day.cached += bucket[1];
    }
  }
  return total;
}

function agentIndex(registry) {
  const byId = new Map();
  for (const [id, agent] of Object.entries(registry?.agents || {})) {
    const value = { ...agent, agentId: id };
    byId.set(id, value);
    for (const alias of agent.aliases || []) if (!byId.has(alias)) byId.set(alias, value);
  }
  return byId;
}

const lifetimeCovers = (agent, state) => {
  const created = Date.parse(agent.createdAt || "");
  const ended = agent.archived ? Date.parse(agent.lastSeenAt || "") : Infinity;
  if (Number.isFinite(created) && state.lastAt < created) return false;
  return !(Number.isFinite(ended) && state.firstAt > ended);
};

// Attribution of a root file. Never a random draw: a folder shared by several agents = no agent.
function attributeFile(file, state, { byId, links, candidatesByCwd, proxyWorkdir }) {
  if (proxyWorkdir && state.cwd === proxyWorkdir) return { kind: "proxy" };
  if (state.marker) return { kind: "agent", agent: byId.get(state.marker) || { agentId: state.marker, name: null, deleted: true }, confidence: "certain", source: "marker" };
  const key = state.provider === "claude" ? `claude:${path.basename(file, ".jsonl")}` : `${state.provider}:${state.thread}`;
  const linked = links?.[key];
  if (linked) return { kind: "agent", agent: byId.get(linked) || { agentId: linked, name: null, deleted: true }, confidence: "certain", source: "link" };
  if (SCRIPTED_ENTRIES.has(state.entry)) return { kind: "outside", reason: "scripted" };
  const candidates = (candidatesByCwd.get(state.cwd) || []).filter((agent) => lifetimeCovers(agent, state));
  if (candidates.length === 1) return { kind: "agent", agent: candidates[0], confidence: "probable", source: "folder" };
  return { kind: "outside", reason: candidates.length > 1 ? "ambiguous" : "no-agent", candidates: candidates.length };
}

// A sub-agent follows its parent. Unknown parent = vanished conversation: it stays visible by its folder, marked as sub-agent.
function ownerKeyOf(state) {
  if (state.provider === "claude") return `claude:${state.session}`;
  return `${state.provider}:${state.parent}`;
}

export function aggregateQuotaStats({ files, registry, from, to, proxyWorkdir = null, proxyRequests = null, antigravityError = null }) {
  const byId = agentIndex(registry);
  const candidatesByCwd = new Map();
  const unique = new Set(byId.values());
  for (const agent of unique) {
    if (!agent.cwd) continue;
    if (!candidatesByCwd.has(agent.cwd)) candidatesByCwd.set(agent.cwd, []);
    candidatesByCwd.get(agent.cwd).push(agent);
  }
  const context = { byId, links: registry?.links, candidatesByCwd, proxyWorkdir };
  const roots = new Map();
  for (const [file, state] of files) {
    if (state.sub) continue;
    const key = state.provider === "claude" ? `claude:${path.basename(file, ".jsonl")}` : `${state.provider}:${state.thread}`;
    roots.set(key, attributeFile(file, state, context));
  }
  const providers = Object.fromEntries(PROVIDERS.map((id) => [id, {
    totals: emptyUsage(), rows: new Map(), outside: new Map(), proxy: { ...emptyUsage(), conversations: 0 }, daily: {}, firstDataAt: null, attribution: { certain: 0, probable: 0, outside: 0, proxy: 0 },
  }]));
  for (const [file, state] of files) {
    const provider = providers[state.provider];
    if (!provider) continue;
    if (state.firstAt) provider.firstDataAt = Math.min(provider.firstDataAt ?? state.firstAt, state.firstAt);
    const usage = usageBetween(state, from, to, provider.daily);
    if (!usage.fresh && !usage.cached && !usage.messages) continue;
    addUsage(provider.totals, usage);
    const attribution = state.sub ? roots.get(ownerKeyOf(state)) || { kind: "outside", reason: "orphan-subagent" } : roots.get(state.provider === "claude" ? `claude:${path.basename(file, ".jsonl")}` : `${state.provider}:${state.thread}`);
    if (attribution.kind === "proxy") {
      addUsage(provider.proxy, usage);
      provider.proxy.conversations += 1;
      provider.attribution.proxy += usage.fresh;
    } else if (attribution.kind === "agent") {
      const id = attribution.agent.agentId;
      let row = provider.rows.get(id);
      if (!row) {
        const { agent } = attribution;
        row = { kind: "agent", agentId: id, name: agent.name || null, deleted: Boolean(agent.deleted || agent.archived), sessionId: agent.sessionId || null, profileId: agent.profileId || null, projectId: agent.projectId || null, shared: Boolean(agent.shared), cwd: agent.cwd || null, ...emptyUsage(), probableFresh: 0, sessions: 0, sub: { ...emptyUsage(), items: [] } };
        provider.rows.set(id, row);
      }
      addUsage(row, usage);
      if (attribution.confidence === "probable") { row.probableFresh += usage.fresh; provider.attribution.probable += usage.fresh; } else provider.attribution.certain += usage.fresh;
      if (state.sub) {
        addUsage(row.sub, usage);
        row.sub.items.push({ label: state.desc || null, type: state.type || null, ...usage });
      } else row.sessions += 1;
    } else {
      const kind = state.entry || "unknown";
      const key = `${state.cwd || ""}\u0000${kind}\u0000${attribution.reason}`;
      let folder = provider.outside.get(key);
      if (!folder) {
        folder = { cwd: state.cwd || null, entry: kind, reason: attribution.reason, ...emptyUsage(), subFresh: 0, sessions: 0 };
        provider.outside.set(key, folder);
      }
      addUsage(folder, usage);
      if (state.sub) folder.subFresh += usage.fresh;
      else folder.sessions += 1;
      provider.attribution.outside += usage.fresh;
    }
  }
  const byFresh = (a, b) => b.fresh - a.fresh || b.cached - a.cached;
  const result = {};
  for (const id of PROVIDERS) {
    const provider = providers[id];
    const rows = [...provider.rows.values()].sort(byFresh);
    for (const row of rows) {
      row.sub.items.sort(byFresh);
      row.sub.moreItems = Math.max(0, row.sub.items.length - MAX_SUB_ITEMS);
      row.sub.items = row.sub.items.slice(0, MAX_SUB_ITEMS);
    }
    const folders = [...provider.outside.values()].sort(byFresh);
    const outside = folders.reduce((sum, folder) => { addUsage(sum, folder); return sum; }, emptyUsage());
    result[id] = { totals: provider.totals, rows, outside: { ...outside, folders }, proxy: provider.proxy, daily: provider.daily, attribution: provider.attribution, firstDataAt: provider.firstDataAt ? new Date(provider.firstDataAt).toISOString() : null };
  }
  const requests = proxyRequests ? Object.fromEntries(Object.entries(proxyRequests).map(([id, list]) => [id, { count: list.filter((at) => at >= from && at < to).length, oldestAt: list.length ? new Date(Math.min(...list)).toISOString() : null }])) : null;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), providers: result, proxy: { workdir: proxyWorkdir, requests }, antigravityError };
}
